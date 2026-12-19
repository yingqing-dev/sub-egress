import {
  generateRegistrationOptions,
  generateAuthenticationOptions,
  verifyRegistrationResponse,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import { and, count, eq } from "drizzle-orm";
import { getCookie } from "hono/cookie";
import { credentials, users, token, type DB } from "@egress/database";
import {
  identify,
  session,
  cookie,
  body,
  type AuthConfig,
  type Service,
  type Web,
} from "./auth";

export function passkeys(app: Service, db: DB, config: AuthConfig) {
  const rpID = new URL(config.origin).hostname;
  const pending = new Map<
    string,
    { challenge: string; owner?: number; until: number }
  >();
  async function current(context: Web) {
    const identity = await identify(db, context, config.localUser);
    if (!identity || identity.method === "api") return;
    return (
      await db
        .select()
        .from(users)
        .where(and(eq(users.id, identity.id), eq(users.active, true)))
    )[0];
  }
  app.post("/api/auth/passkey/:mode/start", async (context) => {
    const mode = context.req.param("mode");
    if (mode !== "register" && mode !== "login") return context.notFound();
    const user = mode === "register" ? await current(context) : undefined;
    if (!user && mode === "register") return context.text("请登录", 401);
    if (user) {
      const [existing] = await db
        .select({ total: count() })
        .from(credentials)
        .where(
          and(eq(credentials.owner, user.id), eq(credentials.kind, "passkey")),
        );
      if ((existing?.total ?? 0) >= 5)
        return context.text("每个账号最多允许绑定 5 个通行密钥", 400);
    }
    const options = user
      ? await generateRegistrationOptions({
          rpName: "sub-egress",
          rpID,
          userName: user.username,
          userID: new TextEncoder().encode(String(user.id)),
          authenticatorSelection: {
            residentKey: "required",
            userVerification: "required",
          },
        })
      : await generateAuthenticationOptions({
          rpID,
          userVerification: "required",
        });
    for (const [key, value] of pending)
      if (value.until < Date.now()) pending.delete(key);
    const key = token();
    pending.set(key, {
      challenge: options.challenge,
      owner: user?.id,
      until: Date.now() + 180000,
    });
    cookie(context, "webauthn", key, 180);
    return context.json(options);
  });
  app.post("/api/auth/passkey/:mode/finish", async (context) => {
    const key = getCookie(context, "webauthn") ?? "";
    const challenge = pending.get(key);
    pending.delete(key);
    if (!challenge || challenge.until < Date.now())
      return context.text("验证请求已失效", 400);
    const expected = {
      expectedOrigin: config.origin,
      expectedRPID: rpID,
      expectedChallenge: challenge.challenge,
      requireUserVerification: true,
    };
    const input = await body(context);
    try {
      if (challenge.owner) {
        if (
          context.req.param("mode") !== "register" ||
          (await current(context))?.id !== challenge.owner
        )
          return context.text("操作已过期", 403);
        const result = await verifyRegistrationResponse({
          ...expected,
          response: input.response,
        });
        if (!result.verified) throw Error();
        const credential = result.registrationInfo.credential;
        const [existing] = await db
          .select({ total: count() })
          .from(credentials)
          .where(
            and(
              eq(credentials.owner, challenge.owner),
              eq(credentials.kind, "passkey"),
            ),
          );
        if ((existing?.total ?? 0) >= 5)
          return context.text("每个账号最多允许绑定 5 个通行密钥", 400);
        await db.insert(credentials).values({
          owner: challenge.owner,
          kind: "passkey",
          name: String(input.name || "通行密钥").slice(0, 64),
          key: "pk:" + credential.id,
          secret: Buffer.from(credential.publicKey).toString("base64"),
          counter: credential.counter,
        });
        return context.json({ ok: true });
      }
      if (context.req.param("mode") !== "login") throw Error();
      const [stored] = await db
        .select()
        .from(credentials)
        .where(eq(credentials.key, "pk:" + input.response.id));
      if (!stored?.secret) throw Error();
      const result = await verifyAuthenticationResponse({
        ...expected,
        response: input.response,
        credential: {
          id: input.response.id,
          publicKey: Buffer.from(stored.secret, "base64"),
          counter: stored.counter,
        },
      });
      if (!result.verified) throw Error();
      const updated = await db
        .update(credentials)
        .set({
          counter: result.authenticationInfo.newCounter,
          used: new Date(),
        })
        .where(
          and(
            eq(credentials.id, stored.id),
            eq(credentials.counter, stored.counter),
          ),
        )
        .returning();
      if (!updated.length) throw Error();
      return session(db, context, stored.owner);
    } catch {
      return context.text("通行密钥验证失败", 400);
    }
  });
}
