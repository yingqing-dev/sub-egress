import {
  generateRegistrationOptions,
  generateAuthenticationOptions,
  verifyRegistrationResponse,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import { getCookie } from "hono/cookie";
import {
  accounts,
  keysFor,
  addKey,
  updateKey,
  resetPassword,
  token,
  type DB,
} from "@egress/database";
import {
  identify,
  digest,
  hashPassword,
  session,
  cookie,
  body,
  type AuthConfig,
  type Service,
  type Web,
} from "./auth";

// 只输出固定分类，库异常可能包含挑战值。Never log raw WebAuthn errors or challenges.
function verificationReason(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (
    /^Unexpected (authentication|registration) response challenge/.test(message)
  )
    return "challenge_mismatch";
  if (/^Unexpected (authentication|registration) response origin/.test(message))
    return "origin_mismatch";
  if (/RP ID|rpIDHash/i.test(message)) return "rp_id_mismatch";
  if (message.startsWith("Response counter value")) return "counter_rejected";
  if (message.startsWith("User verification required"))
    return "user_verification_required";
  return "invalid_response";
}
function browser(ua: string) {
  if (/Edg\//.test(ua)) return "Edge";
  if (/Firefox|FxiOS/.test(ua)) return "Firefox";
  if (/Chrome|CriOS/.test(ua)) return "Chrome";
  if (/Safari/.test(ua)) return "Safari";
  return "Other";
}

export function passkeys(app: Service, db: DB, config: AuthConfig) {
  const rpID = new URL(config.origin).hostname;
  const pending = new Map<
    string,
    {
      challenge: string;
      owner?: number;
      until: number;
      startId: string;
      mode: string;
      sessionKey?: string;
    }
  >();
  async function current(context: Web) {
    const identity = await identify(db, context, config.localUser);
    if (!identity || identity.method === "api") return;
    return (await accounts(db, { id: identity.id, active: true }))[0];
  }
  app.post("/api/auth/passkey/:mode/:step", async (context) => {
    const { mode, step } = context.req.param();
    const passwordAction = mode === "password" || mode === "clear-password";
    if (!passwordAction && mode !== "register" && mode !== "login")
      return context.notFound();
    if (step !== "start" && step !== "finish") return context.notFound();
    const requestId = crypto.randomUUID();
    context.header("X-Request-Id", requestId);
    let stage: string = step;
    let startId: string | undefined;
    function report(reason: string, response: Response) {
      const entry = JSON.stringify({
        event: "passkey",
        time: new Date().toISOString(),
        requestId,
        startId,
        mode,
        step,
        stage,
        reason,
        status: response.status,
        browser: browser(context.req.header("user-agent") ?? ""),
      });
      if (response.ok) console.info(entry);
      else console.warn(entry);
      return response;
    }
    const fail = (
      reason: string,
      message: string,
      status: 400 | 401 | 403 | 500 = 400,
    ) => report(reason, context.text(message, status));
    try {
      const rawSession = getCookie(context, context.get("sessionName"));
      if (
        passwordAction &&
        (context.req.header("origin") !== config.origin ||
          context.req.header("authorization") ||
          !rawSession)
      )
        return fail("session_required", "请在本站登录后操作。", 403);
      const sessionKey =
        passwordAction && rawSession ? digest(rawSession) : undefined;
      if (step === "start") {
        stage = "options";
        const user = mode !== "login" ? await current(context) : undefined;
        if (!user && mode !== "login")
          return fail("session_missing", "请先登录再操作。", 401);
        const existing = user
          ? await keysFor(db, {
              owner: user.id,
              kinds: ["passkey"],
            })
          : [];
        if (mode === "register" && existing.length >= 5)
          return fail("limit", "每个账号最多允许绑定 5 个通行密钥");
        if (passwordAction && !existing.length)
          return fail("no_passkey", "请先绑定通行密钥。", 403);
        const options =
          user && mode === "register"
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
                allowCredentials: passwordAction
                  ? existing.map((key) => ({ id: key.key.slice(3) }))
                  : undefined,
                userVerification: "required",
              });
        for (const [key, value] of pending)
          if (value.until < Date.now()) pending.delete(key);
        const key = token();
        pending.set(key, {
          mode,
          sessionKey,
          startId: requestId,
          challenge: options.challenge,
          owner: user?.id,
          until: Date.now() + 180000,
        });
        cookie(context, "webauthn", key, 180);
        return report("issued", context.json(options));
      }
      stage = "challenge";
      const key = getCookie(context, "webauthn") ?? "";
      const challenge = pending.get(key);
      startId = challenge?.startId;
      pending.delete(key);
      if (!challenge || challenge.until < Date.now())
        return fail(
          !key ? "cookie_missing" : challenge ? "expired" : "challenge_missing",
          "验证请求已失效，请在同一窗口重新发起验证。",
        );
      if (challenge.mode !== mode || challenge.sessionKey !== sessionKey)
        return fail("mode_mismatch", "操作或会话已改变，请重新验证。", 403);
      if (
        passwordAction &&
        (!challenge.owner || (await current(context))?.id !== challenge.owner)
      )
        return fail("session_changed", "请重新登录后操作。", 403);
      const expected = {
        expectedOrigin: config.origin,
        expectedRPID: rpID,
        expectedChallenge: challenge.challenge,
        requireUserVerification: true,
      };
      const input = await body(context);
      if (typeof input?.response?.id !== "string" || !input.response.id)
        return fail("invalid_response", "设备返回的数据不完整，请重试。");
      if (
        mode === "password" &&
        (typeof input.password !== "string" ||
          input.password.length < 12 ||
          input.password.length > 256)
      )
        return fail("invalid_password", "密码需为 12 至 256 个字符。");
      if (mode === "register" && challenge.owner) {
        stage = "account";
        if ((await current(context))?.id !== challenge.owner)
          return fail(
            "session_changed",
            "登录状态已改变，请重新登录后绑定。",
            403,
          );
        stage = "verify";
        const result = await verifyRegistrationResponse({
          ...expected,
          response: input.response,
        });
        if (!result.verified)
          return fail("registration_rejected", "绑定验证失败，请重新注册。");
        stage = "save";
        const credential = result.registrationInfo.credential;
        const existing = await keysFor(db, {
          owner: challenge.owner,
          kinds: ["passkey"],
        });
        if (existing.length >= 5)
          return fail("limit", "每个账号最多允许绑定 5 个通行密钥");
        await addKey(db, {
          owner: challenge.owner,
          kind: "passkey",
          name: String(input.name || "通行密钥").slice(0, 64),
          key: "pk:" + credential.id,
          secret: Buffer.from(credential.publicKey).toString("base64"),
          counter: credential.counter,
        });
        return report("registered", context.json({ ok: true }));
      }
      stage = "lookup";
      const [stored] = await keysFor(db, {
        owner: challenge.owner,
        kinds: ["passkey"],
        key: "pk:" + input.response.id,
      });
      if (!stored?.secret)
        return fail(
          "credential_missing",
          "未找到匹配的通行密钥，请选择已绑定的密钥或使用其他方式登录。",
        );
      stage = "verify";
      const result = await verifyAuthenticationResponse({
        ...expected,
        response: input.response,
        credential: {
          id: input.response.id,
          publicKey: Buffer.from(stored.secret, "base64"),
          counter: stored.counter,
        },
      });
      if (!result.verified)
        return fail(
          "signature_rejected",
          "服务器未能验证通行密钥，请重试或使用其他方式登录。",
        );
      stage = "counter";
      const updated = await updateKey(
        db,
        stored.id,
        {
          counter: result.authenticationInfo.newCounter,
          used: new Date(),
        },
        stored.counter,
      );
      if (!updated.length)
        return fail("credential_changed", "通行密钥状态已改变，请重试。");
      if (passwordAction) {
        stage = "password";
        if (!sessionKey || stored.owner !== challenge.owner)
          return fail("session_changed", "请重新验证。", 403);
        const password =
          mode === "clear-password" ? null : await hashPassword(input.password);
        if (
          !(await resetPassword(db, stored.owner, password, {
            sessionKey,
            passkeyId: stored.id,
          }))
        )
          return fail(
            "credential_changed",
            "会话或通行密钥已失效，请重新验证。",
            403,
          );
        return report(
          password === null ? "password_removed" : "password_updated",
          context.json({ ok: true }),
        );
      }
      stage = "session";
      const response = await session(db, context, stored.owner);
      return report(
        response.ok ? "signed_in" : "account_unavailable",
        response,
      );
    } catch (error) {
      if (stage === "verify") {
        const reason = verificationReason(error);
        return fail(
          reason,
          reason === "challenge_mismatch"
            ? "验证请求不匹配，请关闭其他登录页后重试。"
            : "服务器未能验证通行密钥，请重试或使用其他登录方式。",
        );
      }
      return fail(
        "server_error",
        stage === "session"
          ? "设备验证通过，但创建登录会话失败，请重试。"
          : "通行密钥服务暂时不可用，请稍后重试。",
        500,
      );
    }
  });
}
