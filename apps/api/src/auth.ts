import { createHash, pbkdf2Sync, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, isNull, gt, or } from "drizzle-orm";
import { getCookie, setCookie } from "hono/cookie";
import type { Context, Hono } from "hono";
import { z } from "zod";
import {
  credentials,
  defaults,
  globals,
  token,
  users,
  type DB,
} from "@egress/database";
import { newMember } from "@egress/contracts";
import { external } from "./external";
import { passkeys } from "./passkeys";
export type Environment = {
  Variables: { account: typeof users.$inferSelect; method: string };
};
export type Service = Hono<Environment>;
export type Web = Context<Environment>;
export type AuthConfig = {
  origin: string;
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
  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, id), eq(users.active, true)));
  if (!user) return context.text("登录失败", 401);
  const raw = token();
  await db.insert(credentials).values({
    owner: id,
    kind: "session",
    key: digest(raw),
    name: "浏览器会话",
    expires: new Date(Date.now() + 86400000),
  });
  cookie(context, "egress", raw, 86400);
  return context.json({ ok: true });
}
export async function identify(db: DB, context: Web, localUser?: number) {
  const header = context.req.header("authorization");
  const stored = getCookie(context, "egress");
  if (!header && !stored && localUser)
    return { id: localUser, method: "local" };
  const method = header ? "api" : "session";
  const raw = header ? header.match(/^Bearer ([^\s]+)$/i)?.[1] : stored;
  if (!raw || raw === "logout") return;
  const [key] = await db
    .select()
    .from(credentials)
    .where(
      and(
        eq(credentials.kind, method),
        eq(credentials.key, digest(raw)),
        or(isNull(credentials.expires), gt(credentials.expires, new Date())),
      ),
    );
  if (!key) return;
  if (header)
    await db
      .update(credentials)
      .set({ used: new Date() })
      .where(eq(credentials.id, key.id));
  return { id: key.owner, method };
}
export async function revoke(db: DB, id: number) {
  await db
    .delete(credentials)
    .where(
      and(
        eq(credentials.owner, id),
        inArray(credentials.kind, ["session", "api"]),
      ),
    );
}
export function auth(app: Service, db: DB, config: AuthConfig) {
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
    const [global] = await db.select().from(globals);
    return context.json({
      local: !!config.localUser,
      registration: !!global?.value.registration,
      oidc: !!(config.issuer && config.clientId && config.secret),
      github: !!(config.githubId && config.githubSecret),
    });
  });
  app.post("/api/auth/login", async (context) => {
    const input = z
      .object({
        username: z.string().min(1).max(256),
        password: z.string().min(1).max(4096),
      })
      .safeParse(await body(context));
    if (!input.success) return context.text("账号或密码错误", 401);
    const [account] = await db
      .select()
      .from(users)
      .where(eq(users.username, input.data.username));
    if (
      !account?.password ||
      !account.active ||
      !(await verifyPassword(account.password, input.data.password))
    )
      return context.text("账号或密码错误", 401);
    return session(db, context, account.id);
  });
  app.post("/api/auth/register", async (context) => {
    const [global] = await db.select().from(globals);
    if (!global?.value.registration) return context.text("未开放注册", 403);
    const input = newMember.required().safeParse(await body(context));
    if (!input.success) return context.text("请检查用户名和密码长度", 400);
    const [account] = await db
      .insert(users)
      .values({
        username: input.data.username,
        password: await hashPassword(input.data.password),
        settings: defaults,
        token: token(),
      })
      .onConflictDoNothing()
      .returning();
    if (!account) return context.text("用户名不可用", 409);
    return session(db, context, account.id);
  });
  if (config.localUser)
    app.post("/api/auth/local", (context) =>
      session(db, context, config.localUser!),
    );
  app.post("/api/auth/logout", async (context) => {
    const raw = getCookie(context, "egress");
    if (raw)
      await db
        .delete(credentials)
        .where(
          and(
            eq(credentials.kind, "session"),
            eq(credentials.key, digest(raw)),
          ),
        );
    cookie(context, "egress", "logout", 86400 * 365);
    return context.json({ ok: true });
  });
  external(app, db, config);
  passkeys(app, db, config);
  app.use("/api/*", async (context, next) => {
    const identity = await identify(db, context, config.localUser);
    if (!identity) return context.text("请登录", 401);
    const [account] = await db
      .select()
      .from(users)
      .where(and(eq(users.id, identity.id), eq(users.active, true)));
    if (!account) return context.text("请登录", 401);
    if (context.req.path.startsWith("/api/admin/") && account.role !== "admin")
      return context.text("无权限", 403);
    if (
      identity.method === "api" &&
      (!["GET", "HEAD"].includes(context.req.method) ||
        context.req.path !== "/api/workspace")
    )
      return context.text("API 密钥只允许读取工作台", 403);
    context.set("account", account);
    context.set("method", identity.method);
    await next();
  });
  app.put("/api/theme", async (context) => {
    const input = z
      .object({ theme: z.enum(["dark", "light", "system"]) })
      .safeParse(await body(context));
    if (!input.success) return context.text("主题无效", 400);
    await db
      .update(users)
      .set(input.data)
      .where(eq(users.id, context.get("account").id));
    return context.json({ ok: true });
  });
  app.get("/api/security/:id", async (context) => {
    const me = context.get("account");
    const id = Number(context.req.param("id"));
    if (id !== me.id && me.role !== "admin") return context.text("无权限", 403);
    const [account] = await db.select().from(users).where(eq(users.id, id));
    if (!account) return context.text("找不到账号", 404);
    const keys = await db
      .select({
        id: credentials.id,
        name: credentials.name,
        kind: credentials.kind,
        created: credentials.created,
        used: credentials.used,
        expires: credentials.expires,
        secret: credentials.secret,
      })
      .from(credentials)
      .where(
        and(
          eq(credentials.owner, id),
          inArray(credentials.kind, ["passkey", "oidc", "github", "api"]),
        ),
      );
    return context.json({
      keys: keys.map(({ secret, ...key }) => {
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
      me.password &&
      !(await verifyPassword(me.password, input.data.old ?? ""))
    )
      return context.text("当前密码不正确", 403);
    const password = await hashPassword(input.data.password);
    await db.transaction(async (tx) => {
      await tx.update(users).set({ password }).where(eq(users.id, id));
      await tx
        .delete(credentials)
        .where(and(eq(credentials.owner, id), eq(credentials.kind, "session")));
    });
    return id === me.id ? session(db, context, id) : context.json({ ok: true });
  });
  app.post("/api/security/api", async (context) => {
    const input = z
      .object({
        name: z.string().trim().min(1).max(64),
        days: z.number().int().min(1).max(3650),
      })
      .safeParse(await body(context));
    if (!input.success) return context.text("密钥参数错误", 400);
    const existing = await db
      .select({ id: credentials.id })
      .from(credentials)
      .where(
        and(
          eq(credentials.owner, context.get("account").id),
          eq(credentials.kind, "api"),
        ),
      );
    if (existing.length >= 10)
      return context.text("每个账号最多保留 10 个 API 密钥", 400);
    const raw = "se_" + token();
    await db.insert(credentials).values({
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
    const result = await db.transaction(async (tx) => {
      const [account] = await tx
        .select()
        .from(users)
        .where(eq(users.id, id))
        .for("update");
      const keys = await tx
        .select()
        .from(credentials)
        .where(
          and(
            eq(credentials.owner, id),
            inArray(credentials.kind, ["passkey", "oidc", "github", "api"]),
          ),
        );
      const target = keys.find((entry) => entry.id === key);
      if (!account || !target) return false;
      if (
        target.kind !== "api" &&
        !account.password &&
        !keys.some((entry) => entry.kind !== "api" && entry.id !== key)
      )
        return false;
      await tx
        .delete(credentials)
        .where(and(eq(credentials.id, key), eq(credentials.owner, id)));
      return true;
    });
    return result
      ? context.json({ ok: true })
      : context.text("凭据不存在或需先设置其他登录方式", 409);
  });
}
