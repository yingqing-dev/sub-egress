import { Hono } from "hono";
import { randomBytes } from "node:crypto";
import { country } from "@egress/parsers";
import { auth, revoke, type AuthConfig, type Environment } from "./auth";
import { hash } from "@node-rs/argon2";
import { resources } from "./resources";
import { evaluateRoute } from "./routing";
import { bodyLimit } from "hono/body-limit";
import { eq, and } from "drizzle-orm";
import {
  users,
  globals,
  visible,
  token,
  defaults,
  type DB,
} from "@egress/database";
import {
  workspace,
  settings,
  platform,
  newMember,
  toggle,
} from "@egress/contracts";
import { subscriptionOptions } from "@egress/core";
import { defaultGroups } from "@egress/contracts";
import { build, compile, RULES } from "@egress/builders";

export function createApp(
  db: DB,
  localUser?: number,
  options: AuthConfig = { origin: "http://127.0.0.1:8100" },
) {
  const app = new Hono<Environment>();
  app.get("/health", async (context) => {
    await db.select({ id: globals.id }).from(globals);
    return context.json({ status: "ok" });
  });
  app.get("/api/version", (context) => context.json({ version: "2.0.0" }));
  app.onError((_, c) => c.json({ error: "请求处理失败" }, 500));
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    c.header("Referrer-Policy", "no-referrer");
    await next();
  });
  app.get("/c/:token", async (c) => {
    const [user] = await db
      .select()
      .from(users)
      .where(
        and(
          eq(users.token, c.req.param("token").trim()),
          eq(users.active, true),
        ),
      );
    if (!user) return c.text("Forbidden", 403);
    const [global] = await db.select().from(globals);
    if (!global) return c.text("Unavailable", 503);
    const options = subscriptionOptions(
      c.req.query(),
      c.req.header("user-agent") ?? "",
      global.value.target,
    );
    if (!options) return c.text("Invalid options", 400);
    const sources = (await visible(db, user.id)).filter((s) => s.enabled);
    const entries = sources
      .sort((left, right) => left.id - right.id)
      .flatMap((s) =>
        s.proxies.map((config) => ({
          config,
          premium: s.premium,
          source: s.name,
          sourceId: s.id,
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
      [...global.value.rules, ...user.settings.rules],
      user.settings.port,
      user.settings.groups ?? defaultGroups,
      [global.value.native, user.settings.native].filter(Boolean).join("\n"),
      user.settings.terminal,
      global.value.regions,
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
    c.header("profile-web-page-url", new URL(c.req.url).origin + "/");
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
  app.use("/api/*", bodyLimit({ maxSize: 1024 * 1024 }));
  auth(app, db, { ...options, localUser });
  resources(app, db);
  app.get("/api/routing", async (context) => {
    const account = context.get("account");
    const [global] = await db.select().from(globals);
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
    const [global] = await db.select().from(globals);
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
    const memberRows =
      me.role === "admin"
        ? await db
            .select({
              id: users.id,
              username: users.username,
              active: users.active,
              created: users.created,
              role: users.role,
              token: users.token,
            })
            .from(users)
            .orderBy(users.id)
        : [];
    const members = memberRows.map(({ token, ...member }) => ({
      ...member,
      tokenSuffix: token.slice(-4),
    }));
    const [global] = await db.select().from(globals);
    return c.json(
      workspace.parse({
        me,
        theme: me.theme,
        members,
        platform: global?.value,
        settings: me.settings,
        sources: sources.map((s) => ({
          ...s,
          remote: s.urls.length > 0,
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
              name: p.name,
              type: p.type,
              server: p.server == null ? undefined : String(p.server),
              port: p.port == null ? undefined : Number(p.port),
              region: String(p.country_code ?? country(p.name)),
              source: s.name,
              premium: s.premium,
              manual: Boolean(p.manual_only),
              dialer: Boolean(p.dialer_only) || p.type === "tailscale",
            })),
          ),
      }),
    );
  });
  app.get("/api/link", (c) =>
    c.json({ path: "/c/" + encodeURIComponent(c.get("account").token) }),
  );
  app.post("/api/rotate", async (c) => {
    await db
      .update(users)
      .set({ token: token() })
      .where(eq(users.id, c.get("account").id));
    return c.json({ ok: true });
  });
  app.put("/api/settings", async (c) => {
    const data = settings.safeParse(await c.req.json().catch(() => null));
    if (!data.success) return c.text("设置格式错误", 400);
    await db
      .update(users)
      .set({ settings: data.data })
      .where(eq(users.id, c.get("account").id));
    return c.json({ ok: true });
  });
  app.put("/api/admin/platform", async (c) => {
    const data = platform.safeParse(await c.req.json().catch(() => null));
    if (!data.success) return c.text("设置格式错误", 400);
    await db.update(globals).set({ value: data.data }).where(eq(globals.id, 1));
    return c.json({ ok: true });
  });
  app.post("/api/admin/users", async (c) => {
    const parsed = newMember
      .required()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.text("用户名格式错误", 400);
    const generated = parsed.data.password
      ? undefined
      : randomBytes(15).toString("base64url");
    const password = parsed.data.password ?? generated;
    const rows = await db
      .insert(users)
      .values({
        ...parsed.data,
        password: await hash(password!),
        settings: defaults,
        token: token(),
      })
      .onConflictDoNothing()
      .returning();
    return rows.length
      ? c.json({
          ok: true,
          username: rows[0]!.username,
          ...(generated ? { initialPassword: generated } : {}),
        })
      : c.text("用户名重复", 409);
  });
  app.get("/api/admin/users/:id/token", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isSafeInteger(id)) return c.text("用户不存在", 404);
    const [account] = await db
      .select({ token: users.token })
      .from(users)
      .where(eq(users.id, id));
    return account
      ? c.json({ token: account.token })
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
    const rows = await db
      .update(users)
      .set({ active: data.data.enabled })
      .where(eq(users.id, id))
      .returning();
    if (rows.length && !data.data.enabled) await revoke(db, id);
    return rows.length ? c.json({ ok: true }) : c.text("用户不存在", 404);
  });
  return app;
}
