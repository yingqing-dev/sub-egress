import { afterAll, beforeAll, it, expect, describe } from "bun:test";
import {
  seed,
  token,
  visible,
  addFeed,
  addKey,
  keysFor,
  resetPassword,
  history,
  currentFeeds,
  openSQLite,
  type DB,
} from "@egress/database";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openLocal } from "@egress/database/local";
import { createHash, generateKeyPairSync, pbkdf2Sync, sign } from "node:crypto";
import { digest, verifyPassword } from "./auth";
import { workspace, security } from "@egress/contracts";
import { createApp } from "./api";
import { refresh, ping } from "./resources";
import { download, load } from "./network";
import { parse } from "yaml";
describe("PostgreSQL", () => {
  let store: Awaited<ReturnType<typeof openLocal>>;
  beforeAll(async () => {
    store = await openLocal(true);
  });
  afterAll(async () => store?.close());
  it("标准 PostgreSQL 18，隔离测试 schema", async () => {
    const [result] = await store.client`
    select current_schema() as ns, current_setting('server_version_num')::int as version,
           current_setting('TimeZone') as timezone`;
    expect(result.ns).toMatch(/^check_/);
    expect(result.version).toBeGreaterThanOrEqual(180000);
    expect(result.timezone).toBe("UTC");
  });
  it("Bun.SQL 不将 JSONB 数组和对象重复编码成字符串", async () => {
    await seed(store.db);
    const [row] = await store.client`
    select jsonb_typeof(proxies) as proxies, jsonb_typeof(settings) as settings
    from feeds cross join accounts limit 1`;
    expect(row).toMatchObject({ proxies: "array", settings: "object" });
  });
});
for (const engine of ["SQLite", "PostgreSQL"])
  describe(engine + " 业务契约", () => {
    let store: { db: DB; close: () => void | Promise<void> };
    let app: ReturnType<typeof createApp>,
      admin: typeof app,
      member: typeof app;
    beforeAll(async () => {
      store =
        engine === "SQLite"
          ? openSQLite(
              join(mkdtempSync(join(tmpdir(), "egress-")), "workflow.db"),
              true,
            )
          : await openLocal(true);
      await seed(store.db);
      app = createApp(store.db);
      admin = createApp(store.db, 1);
      member = createApp(store.db, 2);
    });
    afterAll(async () => store?.close());
    const json = (data: unknown, method = "POST", cookie = "") => ({
      method,
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(data),
    });
    const cookieFor = (result: Response) =>
      result.headers.get("set-cookie")?.split(";")[0] ?? "";
    it("临时登录仅管理员会话签发，预览不消耗，并发仅成功一次，可撤销", async () => {
      const path = "/api/admin/users/2/tickets";
      const cookie = cookieFor(
        await admin.request("/api/auth/local", json({})),
      );
      const origin = "http://127.0.0.1:8100";
      const headers = { origin, cookie };
      const issue = async () => {
        const result = await app.request(path, { method: "POST", headers });
        expect(result.status).toBe(200);
        const { url } = (await result.json()) as { url: string };
        return new URL(url).searchParams.get("ticket");
      };
      const redeem = (ticket: string | null, confirm = true) =>
        app.request("/api/auth/ticket", {
          ...json({ ticket, confirm }),
          headers: { origin, "content-type": "application/json" },
        });
      expect(
        (await member.request(path, { method: "POST", headers: { origin } }))
          .status,
      ).toBe(403);
      expect(
        (await app.request(path, { method: "POST", headers: { cookie } }))
          .status,
      ).toBe(403);
      const first = await issue();
      expect(cookieFor(await redeem(first, false))).toBe("");
      const results = await Promise.all([redeem(first), redeem(first)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
      expect(!!cookieFor(results.find((r) => r.ok)!)).toBe(true);
      const second = await issue();
      const rows = (await (await app.request(path, { headers })).json()) as {
        id: number;
      }[];
      expect(
        (
          await app.request(`${path}/${rows[0]!.id}`, {
            method: "DELETE",
            headers,
          })
        ).ok,
      ).toBe(true);
      expect((await redeem(second)).status).toBe(401);
    });
    it("旧 PBKDF2 密码仍可验证，拒绝错误密码", async () => {
      const password = token();
      const salt = Buffer.from(token(), "hex");
      const digest = pbkdf2Sync(password, salt, 100000, 32, "sha256");
      const stored = `pbkdf2:sha256:100000$${salt.toString("hex")}$${digest.toString("hex")}`;
      expect(await verifyPassword(stored, password)).toBe(true);
      expect(await verifyPassword(stored, token())).toBe(false);
    });
    it("关闭免密后禁止匿名访问，注册开关与账号权限生效", async () => {
      const data = { username: "tester", password: token() };
      expect((await app.request("/api/auth/local", json({}))).status).toBe(401);
      expect((await app.request("/api/auth/register", json(data))).status).toBe(
        403,
      );
      expect(
        (
          await admin.request(
            "/api/admin/platform",
            json(
              { target: "clash", rules: [], interval: 6, registration: true },
              "PUT",
            ),
          )
        ).ok,
      ).toBe(true);
      const result = await app.request("/api/auth/register", json(data));
      expect(result.ok).toBe(true);
      const cookie = cookieFor(result);
      expect(
        (await app.request("/api/admin/users", json(data, "POST", cookie)))
          .status,
      ).toBe(403);
      expect(
        (await app.request("/api/workspace", { headers: { cookie } })).ok,
      ).toBe(true);
      await app.request("/api/auth/logout", json({}, "POST", cookie));
      expect(
        (await app.request("/api/workspace", { headers: { cookie } })).status,
      ).toBe(401);
    });
    it("管理员重置密码、用户修改密码、API 密钥撤销均不轮换订阅令牌", async () => {
      const link = (await (await member.request("/api/link")).json()).path;
      const password = token();
      expect(
        (
          await admin.request(
            "/api/security/2/password",
            json({ password }, "PUT"),
          )
        ).ok,
      ).toBe(true);
      const result = await app.request(
        "/api/auth/login",
        json({ username: "lin", password }),
      );
      expect(result.ok).toBe(true);
      const cookie = cookieFor(result);
      expect(
        (
          await app.request(
            "/api/security/2/password",
            json({ old: "wrong", password: token() }, "PUT", cookie),
          )
        ).status,
      ).toBe(403);
      const changed = await app.request(
        "/api/security/2/password",
        json({ old: password, password: token() }, "PUT", cookie),
      );
      expect(changed.ok).toBe(true);
      expect(
        (await app.request("/api/workspace", { headers: { cookie } })).status,
      ).toBe(401);
      const session = cookieFor(changed);
      const key = await (
        await app.request(
          "/api/security/api",
          json({ name: "automation", days: 1 }, "POST", session),
        )
      ).json();
      const headers = { authorization: "Bearer " + key.value };
      expect((await app.request("/api/workspace", { headers })).ok).toBe(true);
      expect((await app.request("/api/routing", { headers })).ok).toBe(true);
      expect(
        (
          await app.request("/api/routing/check?query=ops.hosecloud.com", {
            headers,
          })
        ).ok,
      ).toBe(true);
      const currentSettings = (
        await (await app.request("/api/workspace", { headers })).json()
      ).settings;
      const iconUrl = "https://example.org/icons/github.png";
      expect(
        (
          await app.request("/api/settings", {
            method: "PUT",
            headers: { ...headers, "content-type": "application/json" },
            body: JSON.stringify({
              ...currentSettings,
              title: "API Updated",
              groups: [
                {
                  name: "01 GitHub",
                  enabled: true,
                  default_target: "proxy",
                  icon: iconUrl,
                  domains: ["github.com"],
                  exact_domains: [],
                  keywords: [],
                  ip_cidrs: [],
                },
              ],
            }),
          })
        ).ok,
      ).toBe(true);
      expect(
        (
          await app.request("/api/settings", {
            method: "PUT",
            headers: { ...headers, "content-type": "application/json" },
            body: JSON.stringify({
              ...currentSettings,
              groups: [
                {
                  name: "01 BadIcon",
                  enabled: true,
                  default_target: "proxy",
                  icon: "http://insecure.example.org/a.png",
                  domains: ["github.com"],
                  exact_domains: [],
                  keywords: [],
                  ip_cidrs: [],
                },
              ],
            }),
          })
        ).status,
      ).toBe(400);
      expect(
        await (await app.request(link + "?target=flclash")).text(),
      ).toContain(`icon: ${iconUrl}`);
      expect(
        (await (await app.request("/api/workspace", { headers })).json())
          .settings.title,
      ).toBe("API Updated");
      expect(
        (
          await app.request("/api/admin/platform", {
            method: "PUT",
            headers: { ...headers, "content-type": "application/json" },
            body: JSON.stringify({}),
          })
        ).status,
      ).toBe(403);
      expect(
        (await app.request("/api/rotate", { method: "POST", headers })).status,
      ).toBe(403);
      const adminKey = await (
        await admin.request(
          "/api/security/api",
          json({ name: "admin-cli", days: 1 }),
        )
      ).json();
      const adminHeaders = { authorization: "Bearer " + adminKey.value };
      const currentPlatform = (
        await (
          await app.request("/api/workspace", { headers: adminHeaders })
        ).json()
      ).platform;
      expect(
        (
          await app.request("/api/admin/platform", {
            method: "PUT",
            headers: { ...adminHeaders, "content-type": "application/json" },
            body: JSON.stringify(currentPlatform),
          })
        ).ok,
      ).toBe(true);
      expect(
        (
          await app.request("/api/admin/users", {
            method: "POST",
            headers: { ...adminHeaders, "content-type": "application/json" },
            body: JSON.stringify({ username: "blocked" }),
          })
        ).status,
      ).toBe(403);
      const info = security.parse(
        await (await member.request("/api/security/2")).json(),
      );
      expect(info.keys.length).toBe(1);
      const rename = "/api/security/api/" + info.keys[0]!.id;
      const change = json({ name: " monitor " }, "PUT");
      expect((await admin.request(rename, change)).status).toBe(404);
      expect(
        (await member.request(rename, json({ name: " " }, "PUT"))).status,
      ).toBe(400);
      expect((await member.request(rename, change)).ok).toBe(true);
      const renamed = security.parse(
        await (await member.request("/api/security/2")).json(),
      );
      expect(renamed.keys[0]).toMatchObject({
        ...info.keys[0]!,
        name: "monitor",
      });
      expect(
        (await app.request(rename, { method: "PUT", headers })).status,
      ).toBe(403);
      expect((await app.request("/api/workspace", { headers })).ok).toBe(true);
      expect(
        (
          await member.request("/api/security/2/" + info.keys[0]!.id, {
            method: "DELETE",
          })
        ).ok,
      ).toBe(true);
      expect((await app.request("/api/workspace", { headers })).status).toBe(
        401,
      );
      expect((await app.request(link)).ok).toBe(true);
    });
    it("个人资料只更新本人，头像与订阅设置独立保存", async () => {
      const self = createApp(store.db, 3);
      const read = async () =>
        workspace.parse(await (await self.request("/api/workspace")).json());
      const before = await read();
      const url = "https://example.com/photo.png";
      const write = (displayName: string, avatarUrl: string) =>
        self.request("/api/profile", json({ displayName, avatarUrl }, "PUT"));
      const rename = "/api/admin/users/3/username";
      const change = json({ username: "new-user" }, "PUT");
      expect(
        (
          await self.request(
            "/api/profile",
            json(
              { username: "new-user", displayName: "别名", avatarUrl: url },
              "PUT",
            ),
          )
        ).status,
      ).toBe(403);
      expect((await self.request(rename, change)).status).toBe(403);
      expect(
        (await admin.request(rename, json({ username: "lin" }, "PUT"))).status,
      ).toBe(409);
      expect((await write("new-user", "http://example.com")).status).toBe(400);
      expect(
        (await write("new-user", "https://user:pass@example.com")).status,
      ).toBe(400);
      expect((await write("中文别名", url)).ok).toBe(true);
      expect((await read()).me.username).toBe(before.me.username);
      expect((await admin.request(rename, change)).ok).toBe(true);
      expect((await read()).settings).toEqual(before.settings);
      expect(
        (await self.request("/api/settings", json(before.settings, "PUT"))).ok,
      ).toBe(true);
      expect((await read()).me).toMatchObject({
        id: 3,
        username: "new-user",
        displayName: "中文别名",
        avatarUrl: url,
      });
      expect(
        (await (await member.request("/api/workspace")).json()).me.username,
      ).toBe("lin");
      expect((await write("", "")).ok).toBe(true);
      expect((await read()).me).toMatchObject({
        avatarUrl: "",
        displayName: "",
        username: "new-user",
      });
      expect(
        (
          await admin.request(
            rename,
            json({ username: before.me.username }, "PUT"),
          )
        ).ok,
      ).toBe(true);
    });
    it("通行密钥挑战一次有效，未知第三方回调被拒绝", async () => {
      expect(
        (await app.request("/api/auth/passkey/register/start", json({})))
          .status,
      ).toBe(401);
      const result = await member.request(
        "/api/auth/passkey/register/start",
        json({}),
      );
      expect(result.ok).toBe(true);
      const cookie = cookieFor(result);
      for (let attempt = 0; attempt < 2; attempt++)
        expect(
          (
            await member.request(
              "/api/auth/passkey/register/finish",
              json({ response: {} }, "POST", cookie),
            )
          ).status,
        ).toBe(400);
      expect(
        (await app.request("/api/auth/oidc/callback?state=unknown")).status,
      ).toBe(400);
      expect((await app.request("/api/auth/github/start")).status).toBe(404);
    });
    it("通行密钥改密与移除绑定操作、用户及会话，保留当前登录", async () => {
      const origin = "http://127.0.0.1:8100";
      const post = (path: string, cookie: string, data: unknown = {}) =>
        app.request(`/api/auth/passkey/${path}`, {
          ...json(data),
          headers: { origin, cookie, "content-type": "application/json" },
        });
      const login = (password: string) =>
        app.request("/api/auth/login", json({ username: "lin", password }));
      const initial = token(),
        next = token();
      await admin.request(
        "/api/security/2/password",
        json({ password: initial }, "PUT"),
      );
      const cookie = cookieFor(await login(initial)),
        other = cookieFor(await login(initial));
      expect((await post("clear-password/start", cookie)).status).toBe(403);
      expect(
        (
          await app.request(
            "/api/security/2/password",
            json({ password: null }, "PUT", cookie),
          )
        ).status,
      ).toBe(400);
      // 用一次性测试密钥生成标准 ES256 断言。Sign test assertions with an ephemeral ES256 key.
      const { publicKey, privateKey } = generateKeyPairSync("ec", {
        namedCurve: "prime256v1",
      });
      const { x, y } = publicKey.export({ format: "jwk" });
      const secret = Buffer.concat([
        Buffer.from("a5010203262001215820", "hex"),
        Buffer.from(x!, "base64url"),
        Buffer.from("225820", "hex"),
        Buffer.from(y!, "base64url"),
      ]).toString("base64");
      const id = token();
      await addKey(store.db, {
        owner: 2,
        name: "test",
        kind: "passkey",
        key: `pk:${id}`,
        secret,
      });
      const hash = (value: string | Buffer) =>
        createHash("sha256").update(value).digest();
      async function begin(mode: string) {
        const result = await post(mode + "/start", cookie);
        expect(result.status).toBe(200);
        const { challenge, allowCredentials } = await result.json();
        expect(allowCredentials.map((c: { id: string }) => c.id)).toEqual([id]);
        const client = Buffer.from(
          JSON.stringify({ type: "webauthn.get", challenge, origin }),
        );
        const auth = Buffer.concat([
          hash("127.0.0.1"),
          Buffer.from([5, 0, 0, 0, 0]),
        ]);
        const signature = sign(
          "sha256",
          Buffer.concat([auth, hash(client)]),
          privateKey,
        );
        const response = {
          id,
          rawId: id,
          type: "public-key",
          clientExtensionResults: {},
          response: {
            clientDataJSON: client.toString("base64url"),
            authenticatorData: auth.toString("base64url"),
            signature: signature.toString("base64url"),
          },
        };
        return (action = mode, session = cookie) =>
          post(action + "/finish", session + "; " + cookieFor(result), {
            response,
            password: action === "password" ? next : undefined,
          });
      }
      expect((await (await begin("password"))("clear-password")).status).toBe(
        403,
      );
      expect(
        (await (await begin("clear-password"))("clear-password", other)).status,
      ).toBe(403);
      const update = await begin("password");
      expect((await update()).status).toBe(200);
      expect((await update()).status).toBe(400);
      expect((await login(initial)).status).toBe(401);
      expect((await login(next)).ok).toBe(true);
      expect(
        (await app.request("/api/workspace", { headers: { cookie: other } }))
          .status,
      ).toBe(401);
      const clear = await begin("clear-password");
      expect((await clear()).status).toBe(200);
      expect((await login(next)).status).toBe(401);
      const info = await app.request("/api/security/2", {
        headers: { cookie },
      });
      expect((await info.json()).password).toBe(false);
      expect(
        (
          await app.request(
            "/api/security/2/password",
            json({ password: next }, "PUT", cookie),
          )
        ).status,
      ).toBe(403);
      const [passkey] = await keysFor(store.db, {
        owner: 2,
        kinds: ["passkey"],
      });
      expect(
        (
          await app.request(`/api/security/2/${passkey!.id}`, {
            method: "DELETE",
            headers: { cookie },
          })
        ).status,
      ).toBe(409);
      expect((await (await begin("password"))()).ok).toBe(true);
      expect(
        (
          await app.request(`/api/security/2/${passkey!.id}`, {
            method: "DELETE",
            headers: { cookie },
          })
        ).ok,
      ).toBe(true);
      expect(
        await resetPassword(store.db, 2, null, {
          passkeyId: passkey!.id,
          sessionKey: digest(cookie.split("=")[1]!),
        }),
      ).toBe(false);
      expect((await login(next)).ok).toBe(true);
    });
    it("共享白名单、个人开关、平台开关、软删除即时影响原 URL", async () => {
      const link = (await (await member.request("/api/link")).json()).path;
      const includes = async () =>
        parse(await (await app.request(link)).text()).proxies.some(
          (item: { name: string }) => item.name === "[SHAR] shared-test",
        );
      const data = {
        shared: true,
        premium: false,
        grants: [2],
        name: "shared",
        links: [
          { format: "socks5", url: "socks5://edge.invalid:443#shared-test" },
        ],
      };
      expect((await member.request("/api/sources", json(data))).status).toBe(
        403,
      );
      expect((await admin.request("/api/sources", json(data))).ok).toBe(true);
      const model = workspace.parse(
        await (await member.request("/api/workspace")).json(),
      );
      const id = model.sources.find((source) => source.name === "shared")!.id;
      const path = "/api/sources/" + id;
      const saved = { revision: 0, links: [{ format: "socks5", index: 0 }] };
      expect(
        (await member.request("/api/sources/probe", json({ ...saved, id })))
          .status,
      ).toBe(403);
      expect(
        (await admin.request("/api/sources/probe", json({ ...saved, id }))).ok,
      ).toBe(true);
      expect(
        (await admin.request(path, json({ content: "proxies: []" }, "PUT")))
          .status,
      ).toBe(400);
      expect((await admin.request(path, json(saved, "PUT"))).ok).toBe(true);
      expect((await admin.request(path, json(saved, "PUT"))).status).toBe(409);
      expect(await includes()).toBe(true);
      expect(
        (await member.request("/api/sources/" + id, { method: "DELETE" }))
          .status,
      ).toBe(403);
      expect(
        (await visible(store.db, 3)).some((source) => source.id === id),
      ).toBe(false);
      for (const enabled of [false, true]) {
        expect(
          (await member.request("/api/shared/" + id, json({ enabled }, "PUT")))
            .ok,
        ).toBe(true);
        expect(await includes()).toBe(enabled);
      }
      for (const enabled of [false, true]) {
        expect(
          (await admin.request("/api/sources/" + id, json({ enabled }, "PUT")))
            .ok,
        ).toBe(true);
        expect(await includes()).toBe(enabled);
      }
      expect(
        (await admin.request("/api/sources/" + id, { method: "DELETE" })).ok,
      ).toBe(true);
      expect(await includes()).toBe(false);
    });
    it("多地址同步去重、配额统计、失败回退和并发更新保护", async () => {
      const data = await load(
        [
          { format: "clash", url: "https://one.invalid" },
          { format: "clash", url: "https://two.invalid" },
        ],
        async () => ({
          text: "proxies: [{type: trojan, name: example, server: node.invalid, port: 443}, {type: trojan, name: 剩余流量, server: node.invalid, port: 443}]",
          usage: "upload=5; download=25; total=100; expire=1900000000",
        }),
      );
      expect(data.proxies.length).toBe(1);
      expect(data.quota).toEqual({ used: 30, total: 100, expire: 1900000000 });
      const [feed] = await addFeed(store.db, {
        name: "test",
        ...data,
        proxies: data.proxies.map((proxy) => ({
          ...proxy,
          original_name: proxy.name,
          name: "历史名称",
          legacy_order: 17,
        })),
      });
      expect(
        await refresh(store.db, feed!, async () => {
          throw Error();
        }),
      ).toBe(false);
      const [stored] = await currentFeeds(store.db, feed!.id);
      expect(stored?.status).toBe("error");
      expect(stored?.proxies.length).toBe(1);
      await ping(store.db, stored!, undefined, async () => "10 ms");
      expect(
        (await visible(store.db, 1)).find((source) => source.id === feed!.id)
          ?.latency[0],
      ).toBe("10 ms");
      expect(await refresh(store.db, feed!, async () => data)).toBe(true);
      const [updated] = await currentFeeds(store.db, feed!.id);
      expect(updated?.proxies[0]).toMatchObject({
        name: "历史名称",
        legacy_order: 17,
      });
      expect(await refresh(store.db, feed!, async () => data)).toBe(false);
      const audit = await history(store.db, feed!.id, 0);
      expect(audit.lastSuccess).toBeTruthy();
      expect(audit.items.map((r) => r.status).sort()).toEqual([
        "conflict",
        "failed",
        "success",
      ]);
    });
    it("远程下载拦截本机、内网与非 HTTPS 地址", async () => {
      for (const url of [
        "https://127.0.0.1",
        "https://[::1]",
        "https://10.0.0.1",
        "http://example.invalid",
      ])
        await expect(download(url)).rejects.toThrow();
    });
  });
