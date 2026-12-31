import { createHash, pbkdf2Sync, timingSafeEqual } from "node:crypto";
import { getCookie, setCookie } from "hono/cookie";
import type { Context, Hono } from "hono";
import { z } from "zod";
import {
  accounts,
  addAccount,
  updateAccount,
  addKey,
  finishTicket,
  updateKey,
  renameApiKey,
  keysFor,
  revokeKeys,
  removeKey,
  resetPassword,
  securityKinds,
  defaults,
  platformRows,
  token,
  type Account,
  type DB,
} from "@egress/database";
import { newMember } from "@egress/contracts";
import { external } from "./external";
import { passkeys } from "./passkeys";
export type Environment = {
  Variables: { account: Account; method: string; sessionName: string };
};
export type Service = Hono<Environment>;
export type Web = Context<Environment>;
export type AuthConfig = {
  origin: string;
  sessionName?: string;
  setup?: {
    pending(): boolean;
    accepts(code: string): boolean;
    create(username: string, password: string): number | undefined;
    ready(): void;
  };
  localUser?: number;
  issuer?: string;
  clientId?: string;
  secret?: string;
  githubId?: string;
  githubSecret?: string;
};
export const digest = (raw: string) =>
  createHash("sha256").update(raw).digest("hex");
export const hashPassword = (password: string) =>
  Bun.password.hash(password, {
    algorithm: "argon2id",
    memoryCost: 19456,
    timeCost: 2,
  });
export async function verifyPassword(stored: string, password: string) {
  if (stored.startsWith("pbkdf2:sha256:")) {
    try {
      const [algorithm, saltHex, hashHex] = stored.split("$");
      const iterations = Number(algorithm?.split(":")[2]);
      if (
        !Number.isSafeInteger(iterations) ||
        iterations < 100000 ||
        !saltHex ||
        !hashHex ||
        !/^[0-9a-f]+$/i.test(saltHex) ||
        !/^[0-9a-f]+$/i.test(hashHex)
      )
        return false;
      const expected = Buffer.from(hashHex, "hex");
      const actual = pbkdf2Sync(
        password,
        Buffer.from(saltHex, "hex"),
        iterations,
        expected.length,
        "sha256",
      );
      return timingSafeEqual(expected, actual);
    } catch {
      return false;
    }
  }
  try {
    return (
      stored.startsWith("$argon2") &&
      (await Bun.password.verify(password, stored))
    );
  } catch {
    return false;
  }
}
export const body = (context: Web) => context.req.json().catch(() => null);
export const cookie = (
  context: Web,
  name: string,
  value: string,
  seconds: number,
) =>
  setCookie(context, name, value, {
    httpOnly: true,
    sameSite: "Lax",
    secure: context.req.url.startsWith("https:"),
    maxAge: seconds,
    path: "/",
  });
export async function session(db: DB, context: Web, id: number) {
  const [user] = await accounts(db, { id, active: true });
  if (!user) return context.text("登录失败", 401);
  const raw = token();
  await addKey(db, {
    owner: id,
    kind: "session",
    key: digest(raw),
    name: "浏览器会话",
    expires: new Date(Date.now() + 86400000),
  });
  cookie(context, context.get("sessionName"), raw, 86400);
  return context.json({ ok: true });
}
export async function identify(db: DB, context: Web, localUser?: number) {
  const header = context.req.header("authorization");
  const stored = getCookie(context, context.get("sessionName"));
  if (!header && !stored && localUser)
    return { id: localUser, method: "local" };
  const method = header ? "api" : "session";
  const raw = header ? header.match(/^Bearer ([^\s]+)$/i)?.[1] : stored;
  if (!raw || raw === "logout") return;
  const [key] = await keysFor(db, {
    kinds: [method],
    key: digest(raw),
    valid: true,
  });
  if (!key) return;
  if (header) await updateKey(db, key.id, { used: new Date() });
  return { id: key.owner, method };
}
export async function revoke(db: DB, id: number) {
  await revokeKeys(db, { owner: id, kinds: ["session", "api", "ticket"] });
}
function allowsApiKey(method: string, path: string) {
  if (["GET", "HEAD"].includes(method))
    return (
      /^\/api\/sources\/\d+\/diagnostics$/.test(path) ||
      path === "/api/capabilities" ||
      path === "/api/regions" ||
      path === "/api/providers" ||
      path === "/api/relay" ||
      path === "/api/settings" ||
      path === "/api/subscription/summary" ||
      path === "/api/workspace" ||
      path === "/api/routing" ||
      path === "/api/routing/check"
    );
  if (method === "PATCH")
    return (
      path === "/api/admin/regions" ||
      path === "/api/providers" ||
      path === "/api/relay" ||
      path === "/api/admin/providers" ||
      path === "/api/admin/relay" ||
      path === "/api/admin/settings"
    );
  if (method === "PUT")
    return (
      path === "/api/settings" ||
      path === "/api/admin/platform" ||
      /^\/api\/(?:sources|shared)\/\d+$/.test(path)
    );
  if (method === "POST")
    return (
      path === "/api/admin/regions/preview" ||
      path === "/api/sources" ||
      path === "/api/sources/probe" ||
      path === "/api/sources/refresh-all" ||
      path === "/api/ping" ||
      /^\/api\/sources\/\d+$/.test(path)
    );
  if (method === "DELETE") return /^\/api\/sources\/\d+$/.test(path);
  return false;
}
export function auth(app: Service, db: DB, config: AuthConfig) {
  app.use("/api/*", async (context, next) => {
    context.set("sessionName", config.sessionName ?? "egress");
    await next();
  });
  const attempts = new Map<string, { until: number; count: number }>();
  app.use("/api/auth/*", async (context, next) => {
    const key = context.req.path;
    const now = Date.now();
    const current = attempts.get(key);
    if (!current || current.until < now) {
      if (attempts.size > 100) attempts.clear();
      attempts.set(key, { until: now + 60000, count: 1 });
    } else if (++current.count > 40) return context.text("请稍后重试", 429);
    await next();
  });
  app.get("/api/auth/options", async (context) => {
    const [global] = await platformRows(db);
    return context.json({
      setup: !!config.setup?.pending(),
      local: !!config.localUser,
      registration: !!global?.value.registration,
      oidc: !!(config.issuer && config.clientId && config.secret),
      github: !!(config.githubId && config.githubSecret),
    });
  });
  const setup = config.setup;
  if (setup)
    app.post("/api/auth/setup", async (context) => {
      if (!setup.pending()) return context.text("已完成初始化，请登录", 409);
      if (
        context.req.header("origin") !== config.origin ||
        context.req.header("host") !== new URL(config.origin).host
      )
        return context.text("请使用本机管理地址", 403);
      const input = newMember
        .required()
        .extend({ code: z.string() })
        .safeParse(await body(context));
      if (!input.success) return context.text("请检查用户名和密码长度", 400);
      if (!setup.accepts(input.data.code))
        return context.text("配对码无效或已过期，请重新启动服务获取新码", 403);
      const id = setup.create(
        input.data.username,
        await hashPassword(input.data.password),
      );
      if (!id) return context.text("设置已结束，请刷新页面", 409);
      setup.ready();
      return session(db, context, id);
    });
  const ticketDigest = (value: string) =>
    digest(`ticket:${config.origin}:${value}`);
  app.post("/api/auth/ticket", async (context) => {
    if (
      context.req.header("origin") !== config.origin ||
      context.req.header("authorization")
    )
      return context.text("请从本站登录", 403);
    const input = z
      .object({
        ticket: z.string().regex(/^[0-9a-f]{48}$/),
        confirm: z.boolean(),
      })
      .strict()
      .safeParse(await body(context));
    const invalid = () =>
      context.text("链接无效、已使用或已过期，请联系管理员重新签发。", 401);
    if (!input.success) return invalid();
    const [ticket] = await keysFor(db, {
      kinds: ["ticket"],
      key: ticketDigest(input.data.ticket),
      valid: true,
    });
    if (!ticket || ticket.used) return invalid();
    const [account] = await accounts(db, { id: ticket.owner, active: true });
    if (!account) return invalid();
    if (!input.data.confirm)
      return context.json({ username: account.username });
    if (!(await finishTicket(db, account.id, ticket.id, true)).length)
      return invalid();
    return session(db, context, account.id);
  });
  app.post("/api/auth/login", async (context) => {
    const input = z
      .object({
        username: z.string().min(1).max(256),
        password: z.string().min(1).max(4096),
      })
      .safeParse(await body(context));
    if (!input.success) return context.text("账号或密码错误", 401);
    const [account] = await accounts(db, { username: input.data.username });
    if (
      !account?.password ||
      !account.active ||
      !(await verifyPassword(account.password, input.data.password))
    )
      return context.text("账号或密码错误", 401);
    return session(db, context, account.id);
  });
  app.post("/api/auth/register", async (context) => {
    const [global] = await platformRows(db);
    if (!global?.value.registration) return context.text("未开放注册", 403);
    const input = newMember.required().safeParse(await body(context));
    if (!input.success) return context.text("请检查用户名和密码长度", 400);
    const [account] = await addAccount(db, {
      username: input.data.username,
      password: await hashPassword(input.data.password),
      settings: defaults,
      token: token(),
    });
    if (!account) return context.text("用户名不可用", 409);
    return session(db, context, account.id);
  });
  if (config.localUser)
    app.post("/api/auth/local", (context) =>
      session(db, context, config.localUser!),
    );
  app.post("/api/auth/logout", async (context) => {
    const raw = getCookie(context, context.get("sessionName"));
    if (raw) await revokeKeys(db, { kinds: ["session"], key: digest(raw) });
    cookie(context, context.get("sessionName"), "logout", 86400 * 365);
    return context.json({ ok: true });
  });
  external(app, db, config);
  passkeys(app, db, config);
  app.use("/api/*", async (context, next) => {
    const identity = await identify(db, context, config.localUser);
    if (!identity) return context.text("请登录", 401);
    const [account] = await accounts(db, { id: identity.id, active: true });
    if (!account) return context.text("请登录", 401);
    if (context.req.path.startsWith("/api/admin/") && account.role !== "admin")
      return context.text("无权限", 403);
    if (
      identity.method === "api" &&
      !allowsApiKey(context.req.method, context.req.path)
    )
      return context.text("API 密钥不允许访问此接口", 403);
    context.set("account", account);
    context.set("method", identity.method);
    await next();
  });
  const ticketPath = "/api/admin/users/:id/tickets";
  app.use("/api/admin/users/:id/tickets/*", async (context, next) => {
    if (context.get("method") !== "session")
      return context.text("请使用管理员会话", 403);
    await next();
  });
  app.post(ticketPath, async (context) => {
    if (
      context.get("method") !== "session" ||
      context.req.header("origin") !== config.origin
    )
      return context.text("请使用本站管理员会话", 403);
    const owner = Number(context.req.param("id"));
    if (
      !Number.isSafeInteger(owner) ||
      !(await accounts(db, { id: owner, active: true })).length
    )
      return context.text("账号不存在或已停用", 404);
    const raw = token();
    const expires = new Date(Date.now() + 300000);
    await addKey(db, {
      owner,
      name: String(context.get("account").id),
      kind: "ticket",
      key: ticketDigest(raw),
      expires,
    });
    return context.json({
      url: `${config.origin}/login?ticket=${raw}`,
      expires,
    });
  });
  app.get(ticketPath, async (context) => {
    const owner = Number(context.req.param("id"));
    if (!Number.isSafeInteger(owner)) return context.text("账号无效", 400);
    const rows = await keysFor(db, {
      owner,
      kinds: ["ticket", "revoked-ticket"],
    });
    return context.json(
      rows
        .sort((a, b) => b.id - a.id)
        .map(({ id, name, kind, created, expires, used }) => ({
          id,
          issuer: name,
          created,
          expires,
          used,
          revoked: kind === "revoked-ticket",
        })),
    );
  });
  app.delete(`${ticketPath}/:ticket`, async (context) => {
    const owner = Number(context.req.param("id")),
      id = Number(context.req.param("ticket"));
    if (
      context.req.header("origin") !== config.origin ||
      context.get("method") !== "session"
    )
      return context.text("请使用本站管理员会话", 403);
    if (
      !Number.isSafeInteger(owner) ||
      !Number.isSafeInteger(id) ||
      !(await finishTicket(db, owner, id, false)).length
    )
      return context.text("链接已失效", 409);
    return context.json({ ok: true });
  });
  app.put("/api/theme", async (context) => {
    const input = z
      .object({ theme: z.enum(["dark", "light", "system"]) })
      .safeParse(await body(context));
    if (!input.success) return context.text("主题无效", 400);
    await updateAccount(db, context.get("account").id, input.data);
    return context.json({ ok: true });
  });
  app.get("/api/security/:id", async (context) => {
    const me = context.get("account");
    const id = Number(context.req.param("id"));
    if (id !== me.id && me.role !== "admin") return context.text("无权限", 403);
    const [account] = await accounts(db, { id });
    if (!account) return context.text("找不到账号", 404);
    const keys = await keysFor(db, { owner: id, kinds: securityKinds });
    return context.json({
      keys: keys.map(({ secret, id, name, kind, created, used, expires }) => {
        const key = { id, name, kind, created, used, expires };
        if (!["oidc", "github"].includes(key.kind) || !secret) return key;
        try {
          return { ...key, profile: JSON.parse(secret) };
        } catch {
          return key;
        }
      }),
      password: !!account.password,
    });
  });
  app.put("/api/security/:id/password", async (context) => {
    const me = context.get("account"),
      id = Number(context.req.param("id"));
    if (id !== me.id && me.role !== "admin") return context.text("无权限", 403);
    const input = z
      .object({
        old: z.string().max(256).optional(),
        password: z.string().min(12).max(256),
      })
      .safeParse(await body(context));
    if (!input.success) return context.text("密码需为 12 至 256 个字符", 400);
    if (
      id === me.id &&
      !me.password &&
      (await keysFor(db, { owner: id, kinds: ["passkey"] })).length
    )
      return context.text("请使用通行密钥验证后设置密码。", 403);
    if (
      id === me.id &&
      me.password &&
      !(await verifyPassword(me.password, input.data.old ?? ""))
    )
      return context.text("当前密码不正确", 403);
    const password = await hashPassword(input.data.password);
    await resetPassword(db, id, password);
    return id === me.id ? session(db, context, id) : context.json({ ok: true });
  });
  const apiName = z.string().trim().min(1).max(64);
  app.put("/api/security/api/:key", async (context) => {
    const key = Number(context.req.param("key"));
    const input = z
      .object({ name: apiName })
      .strict()
      .safeParse(await body(context));
    if (!input.success || !Number.isSafeInteger(key) || key < 1)
      return context.text("令牌编号无效或名称不在 1 至 64 个字符内", 400);
    const rows = await renameApiKey(
      db,
      context.get("account").id,
      key,
      input.data.name,
    );
    return rows.length
      ? context.json({ ok: true })
      : context.text("个人访问令牌不存在", 404);
  });
  app.post("/api/security/api", async (context) => {
    const input = z
      .object({
        name: apiName,
        days: z.number().int().min(1).max(3650),
      })
      .safeParse(await body(context));
    if (!input.success) return context.text("密钥参数错误", 400);
    const existing = await keysFor(db, {
      owner: context.get("account").id,
      kinds: ["api"],
    });
    if (existing.length >= 10)
      return context.text("每个账号最多保留 10 个 API 密钥", 400);
    const raw = "se_" + token();
    await addKey(db, {
      owner: context.get("account").id,
      kind: "api",
      name: input.data.name,
      key: digest(raw),
      expires: new Date(Date.now() + 86400000 * input.data.days),
    });
    return context.json({ value: raw });
  });
  app.delete("/api/security/:id/:key", async (context) => {
    const me = context.get("account"),
      id = Number(context.req.param("id")),
      key = Number(context.req.param("key"));
    if (id !== me.id && me.role !== "admin") return context.text("无权限", 403);
    const result = await removeKey(db, id, key);
    return result
      ? context.json({ ok: true })
      : context.text("凭据不存在或需先设置其他登录方式", 409);
  });
}
