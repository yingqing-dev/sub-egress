import { agentRoutes, revision } from "./agent";
import rootPackage from "../../../package.json" with { type: "json" };
import { Hono } from "hono";
import { randomBytes } from "node:crypto";
import { country } from "@egress/parsers";
import {
  auth,
  hashPassword,
  revoke,
  type AuthConfig,
  type Environment,
} from "./auth";
import { resources } from "./resources";
import { evaluateRoute } from "./routing";
import { bodyLimit } from "hono/body-limit";
import {
  accounts,
  addAccount,
  updateAccount,
  saveProfile,
  renameAccount,
  saveSettings,
  platformRows,
  platformSnapshot,
  replacePlatform,
  setPlatform,
  visible,
  token,
  defaults,
  type DB,
  type Account,
} from "@egress/database";
import {
  workspace,
  type Workspace,
  personalProfile,
  settings,
  platform,
  newMember,
  toggle,
} from "@egress/contracts";
import { subscriptionOptions } from "@egress/core";
import { defaultGroups } from "@egress/contracts";
import {
  build,
  compile,
  displayProxyName,
  RULES,
  sourceGroupsEnabled,
  relayManualEnabled,
} from "@egress/builders";
import type { sharing } from "./sharing";
import { iconRoutes } from "./icons";

export function createApp(
  db: DB,
  localUser?: number,
  options: AuthConfig & { sharing?: ReturnType<typeof sharing> } = {
    origin: "http://127.0.0.1:8100",
  },
) {
  const app = new Hono<Environment>();
  app.get("/health", async (context) => {
    await platformRows(db);
    return context.json({ status: "ok" });
  });
  app.get("/api/version", (context) =>
    context.json({ version: rootPackage.version }),
  );
  app.onError((_, c) => c.json({ error: "请求处理失败" }, 500));
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    c.header("Referrer-Policy", "no-referrer");
    await next();
  });
  app.route("/", iconRoutes());
  app.route("/", subscriptions(db, options.origin));
  return management(app, db, localUser, options);
}

export async function generateSubscription(
  db: DB,
  user: Account,
  platform: Workspace["platform"],
  options: Parameters<typeof build>[1],
  inspect?: Parameters<typeof build>[8],
  origin?: string,
) {
  const sources = (await visible(db, user.id)).filter((s) => s.enabled);
  const entries = sources
    .sort((left, right) => left.id - right.id)
    .flatMap((s) =>
      s.proxies.map((config) => ({
        config,
        premium: s.premium,
        source: s.name,
        sourceId: s.id,
        sourceCode: s.code,
      })),
    );
  entries.sort(
    (left, right) =>
      Number(left.config.legacy_order ?? Infinity) -
      Number(right.config.legacy_order ?? Infinity),
  );
  const output = build(
    entries,
    options,
    [...platform.rules, ...user.settings.rules],
    user.settings.port,
    user.settings.groups ?? defaultGroups,
    [platform.native, user.settings.native].filter(Boolean).join("\n"),
    user.settings.terminal,
    platform.regions,
    inspect,
    sourceGroupsEnabled(platform.sourceGroups, user.settings.sourceGroups),
    {
      hops: platform.relayHops,
      targets: platform.relayTargets,
      dynamicGlobal: platform.dynamicGlobal === true,
      premium: platform.relayPremium !== false,
      groupNameFlags: platform.groupNameFlags === true,
      nodeNameFlags: platform.nodeNameFlags === true,
      relayManual: relayManualEnabled(
        platform.relayManual,
        user.settings.relayManual,
      ),
      origin,
    },
  );
  return { sources, output };
}
export function subscriptions(db: DB, origin: string) {
  const app = new Hono();
  app.onError((_, context) => context.text("Unavailable", 503));
  app.get("/c/:token", async (c) => {
    c.header("Cache-Control", "private, no-store");
    c.header("Referrer-Policy", "no-referrer");
    const [user] = await accounts(db, {
      token: c.req.param("token").trim(),
      active: true,
    });
    if (!user) return c.text("Forbidden", 403);
    const [global] = await platformRows(db);
    if (!global) return c.text("Unavailable", 503);
    const options = subscriptionOptions(
      c.req.query(),
      c.req.header("user-agent") ?? "",
      global.value.target,
    );
    if (!options) return c.text("Invalid options", 400);
    const { sources, output } = await generateSubscription(
      db,
      user,
      global.value,
      options,
      undefined,
      origin,
    );
    const title = options.title || user.settings.title;
    c.header(
      "content-disposition",
      'inline; filename="' + encodeURIComponent(title) + '.yaml"',
    );
    c.header(
      "profile-title",
      "base64:" + Buffer.from(title).toString("base64"),
    );
    c.header("profile-update-interval", String(global.value.interval * 3600));
    c.header("profile-web-page-url", origin + "/");
    const total = sources.reduce((n, s) => n + (s.quota?.total ?? 0), 0);
    if (total) {
      const used = sources.reduce((n, s) => n + (s.quota?.used ?? 0), 0);
      const expiry = sources.flatMap((s) =>
        s.quota?.expire ? [s.quota.expire] : [],
      );
      c.header(
        "subscription-userinfo",
        `upload=0; download=${used}; total=${total}; expire=${expiry.length ? Math.min(...expiry) : Math.floor(Date.now() / 1000) + 31536000}`,
      );
    }
    return c.body(output.body, 200, {
      "content-type": output.type + "; charset=utf-8",
    });
  });
  return app;
}
function management(
  app: Hono<Environment>,
  db: DB,
  localUser: number | undefined,
  options: AuthConfig & { sharing?: ReturnType<typeof sharing> },
) {
  app.use("/api/*", bodyLimit({ maxSize: 1024 * 1024 }));
  auth(app, db, { ...options, localUser });
  resources(app, db);
  agentRoutes(app, db, generateSubscription, options.origin);
  const share = options.sharing;
  if (share) {
    app.get("/api/admin/sharing", (context) => context.json(share.status()));
    app.put("/api/admin/sharing", async (context) => {
      try {
        share.configure(await context.req.json());
        return context.json(share.status());
      } catch {
        return context.text(
          "无法更改分享，请检查网卡、端口、HTTPS 源站和目录权限",
          400,
        );
      }
    });
  }
  app.get("/api/routing", async (context) => {
    const account = context.get("account");
    const [global] = await platformRows(db);
    if (!global) return context.text("平台设置不可用", 503);
    const inputs = [global.value.native, account.settings.native]
      .filter(Boolean)
      .join("\n");
    const compiled = compile(
      account.settings.groups ?? defaultGroups,
      inputs,
      [...global.value.rules, ...account.settings.rules],
      [],
      undefined,
      RULES,
      {
        main: "[" + account.settings.port + "] 主出站",
        premium: "精选高级",
      },
    );
    const groupByTarget = (target: "DIRECT" | "Proxy" | "Premium") => ({
      admin: global.value.rules
        .filter((rule) => rule.target === target)
        .map((rule) => rule.domain),
      user: account.settings.rules
        .filter((rule) => rule.target === target)
        .map((rule) => rule.domain),
    });
    const nativeLines = (value: string) =>
      value
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith("#"));
    return context.json({
      lines: compiled.lines,
      defaults: RULES,
      overview: {
        direct: groupByTarget("DIRECT"),
        proxy: groupByTarget("Proxy"),
        premium: groupByTarget("Premium"),
        native: {
          admin: nativeLines(global.value.native),
          user: nativeLines(account.settings.native),
        },
      },
    });
  });
  app.get("/api/routing/check", async (context) => {
    const query = context.req.query("query")?.trim();
    if (!query) return context.text("请输入域名、网址或 IP", 400);
    const account = context.get("account");
    const [global] = await platformRows(db);
    if (!global) return context.text("平台设置不可用", 503);
    const sources = (await visible(db, account.id)).filter(
      (source) => source.enabled,
    );
    const result = evaluateRoute(query, {
      port: account.settings.port,
      groups: account.settings.groups ?? defaultGroups,
      userRules: account.settings.rules,
      adminRules: global.value.rules,
      userNative: account.settings.native,
      adminNative: global.value.native,
      hasPremium: sources.some((source) => source.premium),
      defaults: RULES,
    });
    return result
      ? context.json(result)
      : context.text("请输入有效的域名、网址或 IP", 400);
  });
  app.get("/api/workspace", async (c) => {
    const me = c.get("account");
    const sources = await visible(db, me.id, true, me.role === "admin");
    const memberRows = me.role === "admin" ? await accounts(db, {}) : [];
    const members = memberRows.map(
      ({ token, id, username, active, created, role }) => ({
        id,
        username,
        active,
        created,
        role,
        tokenSuffix: token.slice(-4),
      }),
    );
    const [global] = await platformRows(db);
    return c.json(
      workspace.parse({
        me: {
          ...me,
          displayName:
            "displayName" in me.settings ? me.settings.displayName : undefined,
          avatarUrl:
            c.get("method") !== "api" && "avatarUrl" in me.settings
              ? me.settings.avatarUrl
              : undefined,
        },
        theme: me.theme,
        members,
        platform: global?.value,
        platformRevision: global && revision(global.value),
        settings: me.settings,
        sources: sources.map((s) => ({
          ...s,
          remote: s.urls.some((link) => link.format !== "socks5"),
          formats: s.urls.map((link) => link.format),
          checked: s.checked?.toISOString() ?? null,
          subscribed:
            !s.disabled.includes(me.id) &&
            (!s.grants || s.grants.includes(me.id)),
          grants: me.role === "admin" ? s.grants : undefined,
          shared: s.owner === null,
          count: s.proxies.length,
        })),
        nodes: sources
          .filter(
            (s) =>
              s.enabled &&
              !s.disabled.includes(me.id) &&
              (!s.grants || s.grants.includes(me.id)),
          )
          .flatMap((s) =>
            s.proxies.map((p, index) => ({
              feed: s.id,
              index,
              latency: s.latency[index],
              name: displayProxyName(
                p,
                s.code,
                global?.value.nodeNameFlags === true,
              ),
              type: p.type,
              server: p.server == null ? undefined : String(p.server),
              port: p.port == null ? undefined : Number(p.port),
              region: String(p.country_code ?? country(p.name)),
              source: s.name,
              premium: s.premium,
              manual: Boolean(p.manual_only),
              dialer: Boolean(p.dialer_only) || p.type === "tailscale",
              hop:
                p.hop === "direct" || p.hop === "relay" || p.hop === "unknown"
                  ? p.hop
                  : undefined,
              entryRegion:
                p.entry_country == null ? null : String(p.entry_country),
            })),
          ),
      }),
    );
  });
  app.get("/api/link", (c) =>
    c.json({
      path: "/c/" + encodeURIComponent(c.get("account").token),
      origin: share?.origin(),
      configurable: !!share,
    }),
  );
  app.post("/api/rotate", async (c) => {
    await updateAccount(db, c.get("account").id, { token: token() });
    return c.json({ ok: true });
  });
  app.put("/api/profile", async (c) => {
    const me = c.get("account");
    const input = await c.req.json().catch(() => null);
    if (input?.username !== undefined)
      return c.text("登录用户名只能由管理员在用户管理中修改", 403);
    const profile = personalProfile.safeParse(input);
    if (!profile.success) return c.text("显示别名或头像链接格式错误", 400);
    await saveProfile(db, me.id, profile.data);
    return c.json({ ok: true });
  });
  app.put("/api/settings", async (c) => {
    const data = settings.safeParse(await c.req.json().catch(() => null));
    if (!data.success) return c.text("设置格式错误", 400);
    await saveSettings(db, c.get("account").id, data.data);
    return c.json({ ok: true });
  });
  app.put("/api/admin/platform", async (c) => {
    const data = platform.safeParse(await c.req.json().catch(() => null));
    if (!data.success) return c.text("设置格式错误", 400);
    const match = c.req.header("if-match");
    if (match !== undefined) {
      const snapshot = await platformSnapshot(db);
      if (
        match !== revision(snapshot.value) ||
        !(await replacePlatform(db, snapshot.raw, data.data))
      )
        return c.text("平台配置已更新，请核对最新内容后重新保存。", 412);
    } else await setPlatform(db, data.data);
    return c.json({ ok: true, platformRevision: revision(data.data) });
  });
  app.post("/api/admin/users", async (c) => {
    const parsed = newMember.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.text("用户名格式错误", 400);
    const generated = parsed.data.password
      ? undefined
      : randomBytes(15).toString("base64url");
    const password = parsed.data.password ?? generated;
    const rows = await addAccount(db, {
      ...parsed.data,
      password: await hashPassword(password!),
      settings: defaults,
      token: token(),
    });
    return rows.length
      ? c.json({
          ok: true,
          username: rows[0]!.username,
          ...(generated ? { initialPassword: generated } : {}),
        })
      : c.text("用户名重复", 409);
  });
  app.put("/api/admin/users/:id/username", async (c) => {
    const id = Number(c.req.param("id"));
    const input = newMember
      .pick({ username: true })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!Number.isSafeInteger(id) || id < 1 || !input.success)
      return c.text(
        "登录用户名需为 3 至 32 位小写字母、数字、下划线或短横线",
        400,
      );
    const result = await renameAccount(db, id, input.data.username);
    if (result === "duplicate") return c.text("登录用户名已被占用", 409);
    return result === "ok" ? c.json({ ok: true }) : c.text("用户不存在", 404);
  });
  app.get("/api/admin/users/:id/token", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isSafeInteger(id)) return c.text("用户不存在", 404);
    const [account] = await accounts(db, { id });
    return account
      ? c.json({ token: account.token, origin: share?.origin() })
      : c.text("用户不存在", 404);
  });
  app.put("/api/admin/users/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const data = toggle.safeParse(await c.req.json().catch(() => null));
    if (
      !data.success ||
      !Number.isSafeInteger(id) ||
      id === c.get("account").id
    )
      return c.text("无法更改此账号", 400);
    const rows = await updateAccount(db, id, { active: data.data.enabled });
    if (rows.length && !data.data.enabled) await revoke(db, id);
    return rows.length ? c.json({ ok: true }) : c.text("用户不存在", 404);
  });
  return app;
}
