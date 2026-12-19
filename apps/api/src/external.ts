import * as oidc from "openid-client";
import { ProxyAgent } from "undici";
import { getCookie } from "hono/cookie";
import { and, eq } from "drizzle-orm";
import { credentials, token, type DB, users } from "@egress/database";
import {
  cookie,
  identify,
  session,
  type AuthConfig,
  type Service,
} from "./auth";

export function external(app: Service, db: DB, config: AuthConfig) {
  const githubProxy = process.env.GITHUB_PROXY
    ? { dispatcher: new ProxyAgent(process.env.GITHUB_PROXY) }
    : {};
  const pending = new Map<
    string,
    {
      provider: string;
      owner?: number;
      nonce: string;
      verifier: string;
      expires: number;
    }
  >();
  const discovery = () =>
    oidc.discovery(new URL(config.issuer!), config.clientId!, config.secret!);
  app.get("/api/auth/:provider/start", async (context) => {
    const provider = context.req.param("provider");
    const github = provider === "github";
    if (
      github
        ? !config.githubId || !config.githubSecret
        : provider !== "oidc" ||
          !config.issuer ||
          !config.clientId ||
          !config.secret
    )
      return context.notFound();
    const bind =
      context.req.query("bind") === "1" ||
      context.req.query("mode") === "refresh";
    const identity = bind
      ? await identify(db, context, config.localUser)
      : undefined;
    if (bind && (!identity || identity.method === "api"))
      return context.text("请登录", 401);
    const state = token(),
      nonce = token(),
      verifier = oidc.randomPKCECodeVerifier();
    const params = {
      redirect_uri: config.origin + "/api/auth/" + provider + "/callback",
      state,
      code_challenge_method: "S256",
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
    };
    const dest = github
      ? new URL(
          "https://github.com/login/oauth/authorize?" +
            new URLSearchParams({
              ...params,
              client_id: config.githubId!,
              scope: "read:user",
            }),
        )
      : oidc.buildAuthorizationUrl(await discovery(), {
          ...params,
          scope: "openid profile",
          nonce,
          response_type: "code",
        });
    for (const [key, value] of pending)
      if (value.expires < Date.now()) pending.delete(key);
    pending.set(state, {
      provider,
      nonce,
      verifier,
      owner: identity?.id,
      expires: Date.now() + 300000,
    });
    cookie(context, "oauth", state, 300);
    return context.redirect(dest.href);
  });
  app.get("/api/auth/:provider/callback", async (context) => {
    const state = getCookie(context, "oauth") ?? "",
      flow = pending.get(state);
    pending.delete(state);
    if (
      !flow ||
      flow.expires < Date.now() ||
      flow.provider !== context.req.param("provider") ||
      context.req.query("state") !== state
    )
      return context.text("授权已过期", 400);
    const callback = new URL(
      "/api/auth/" + flow.provider + "/callback",
      config.origin,
    );
    let key: string, name: string, profileData: unknown;
    try {
      if (flow.provider === "github") {
        const access = await fetch(
          "https://github.com/login/oauth/access_token",
          {
            method: "POST",
            ...githubProxy,
            headers: { Accept: "application/json" },
            body: new URLSearchParams({
              client_id: config.githubId!,
              client_secret: config.githubSecret!,
              code: context.req.query("code") ?? "",
              redirect_uri: callback.href,
              code_verifier: flow.verifier,
            }),
            signal: AbortSignal.timeout(10000),
          },
        ).then((result) => result.json());
        if (!access.access_token) throw Error();
        const profile = await fetch("https://api.github.com/user", {
          ...githubProxy,
          headers: { Authorization: "Bearer " + access.access_token },
          signal: AbortSignal.timeout(10000),
        }).then((result) => result.json());
        if (!Number.isSafeInteger(profile.id)) throw Error();
        key = "github:" + profile.id;
        name = "GitHub · " + profile.login;
        profileData = profile;
      } else {
        callback.search = new URL(context.req.url).search;
        const result = await oidc.authorizationCodeGrant(
          await discovery(),
          callback,
          {
            expectedState: state,
            expectedNonce: flow.nonce,
            pkceCodeVerifier: flow.verifier,
            idTokenExpected: true,
          },
        );
        const claims = result.claims();
        if (!claims?.sub) throw Error();
        key = "oidc:" + JSON.stringify([claims.iss, claims.sub]);
        name =
          "OIDC · " +
          String(claims.preferred_username ?? claims.name ?? claims.sub);
        profileData = claims;
      }
      if (flow.owner) {
        const identity = await identify(db, context, config.localUser);
        if (identity?.id !== flow.owner || identity.method === "api")
          throw Error();
        const [active] = await db
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.active, true), eq(users.id, flow.owner)));
        if (!active) throw Error();
        const [existing] = await db
          .select()
          .from(credentials)
          .where(eq(credentials.key, key));
        if (existing && existing.owner !== flow.owner) throw Error();
        if (existing)
          await db
            .update(credentials)
            .set({
              name,
              secret: JSON.stringify(profileData),
              used: new Date(),
            })
            .where(eq(credentials.id, existing.id));
        else
          await db.insert(credentials).values({
            owner: flow.owner,
            kind: flow.provider,
            name,
            key,
            secret: JSON.stringify(profileData),
            used: new Date(),
          });
        return context.redirect("/security/oauth");
      }
      const [record] = await db
        .select()
        .from(credentials)
        .where(eq(credentials.key, key));
      if (!record)
        return context.text("请先登录已有账号，再从账号安全绑定此身份。", 403);
      const response = await session(db, context, record.owner);
      if (!response.ok) return response;
      await db
        .update(credentials)
        .set({ used: new Date() })
        .where(eq(credentials.id, record.id));
      return context.redirect("/");
    } catch {
      return context.text("第三方登录失败，请检查绑定与授权状态", 400);
    }
  });
}
