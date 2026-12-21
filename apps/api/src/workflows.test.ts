import { afterAll, beforeAll, it, expect, describe } from "bun:test";
import {
  seed,
  token,
  visible,
  addFeed,
  currentFeeds,
  openSQLite,
  type DB,
} from "@egress/database";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openLocal } from "@egress/database/local";
import { pbkdf2Sync } from "node:crypto";
import { verifyPassword } from "./auth";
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
      expect(
        (await app.request("/api/rotate", { method: "POST", headers })).status,
      ).toBe(403);
      const info = security.parse(
        await (await member.request("/api/security/2")).json(),
      );
      expect(info.keys.length).toBe(1);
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
    it("共享白名单、个人开关、平台开关、软删除即时影响原 URL", async () => {
      const link = (await (await member.request("/api/link")).json()).path;
      const includes = async () =>
        parse(await (await app.request(link)).text()).proxies.some(
          (item: { name: string }) => item.name === "shared-test",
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
