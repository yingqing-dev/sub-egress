import { beforeAll, afterAll, expect, it } from "bun:test";
import { parse } from "yaml";
import { token } from "@egress/database";
import { openLocal } from "@egress/database/local";
import { importSnapshot } from "@egress/database/import";
import { createApp } from "./api";
const first = token(),
  second = token(),
  blocked = token();
const snapshot = {
  users: [first, second, blocked].map((sub_hash_token, i) => ({
    id: 41 + i,
    username: "member" + i,
    role: i ? "user" : "admin",
    is_active: i !== 2,
    sub_hash_token,
    subscription_title: "本地测试",
    created_at: "2026-01-02",
    disabled_shared_sources: i ? "1" : "",
  })),
  sources: ["public", "limited", "private", "removed", "off", "tail"].map(
    (name, i) => ({
      name,
      id: i + 1,
      is_shared: i !== 2,
      owner_user_id: i === 2 ? 42 : null,
      enabled: i !== 4,
      deleted_at: i === 3 ? "2026-01-02" : null,
      share_scope: i === 1 ? "selected" : "all",
      tier: "standard",
      traffic_total: 100,
      traffic_used: 10,
    }),
  ),
  source_user_grants: [{ source_id: 2, user_id: 41 }],
  nodes: ["public", "limited", "private", "removed", "off", "tail"].map(
    (display_name, i) => ({
      source_id: i + 1,
      display_name,
      config_json:
        i === 5
          ? { type: "tailscale" }
          : {
              type: "trojan",
              server: "example.invalid",
              port: 443,
              password: token(),
            },
    }),
  ),
  settings: [],
};
let store: Awaited<ReturnType<typeof openLocal>>;
let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  store = await openLocal(true);
  await importSnapshot(store.db, snapshot);
  app = createApp(store.db, 1);
}, 30000);
afterAll(async () => {
  await store?.close();
});
const read = (key: string, q = "") => app.request("/c/" + key + q);
it("系统组图标无需登录即可读取", async () => {
  const response = await app.request("/icons/company.png");
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("image/png");
  expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(100);
});
it("原路径和令牌保留，授权、禁用、删除及私有源隔离", async () => {
  for (const [key, expected] of [
    [first, ["public", "limited"]],
    [second, ["private"]],
  ] as const) {
    const r = await read(key);
    expect(r.status).toBe(200);
    expect(
      parse(await r.text()).proxies.map((p: { name: string }) => p.name),
    ).toEqual(
      expected.map((name) => `[${name.toUpperCase().slice(0, 4)}] ${name}`),
    );
  }
  expect((await read(blocked)).status).toBe(403);
  expect((await read("invalid")).status).toBe(403);
  await expect(importSnapshot(store.db, snapshot)).rejects.toThrow(
    "目标库必须为空",
  );
});
it("HEAD 标题、配额和更新间隔使用原单位", async () => {
  const r = await app.request("/c/" + first + "?title=demo", {
    method: "HEAD",
  });
  expect(r.headers.get("profile-title")).toBe("base64:ZGVtbw==");
  expect(r.headers.get("subscription-userinfo")).toContain(
    "download=30; total=300",
  );
  expect(r.headers.get("profile-update-interval")).toBe("43200");
  expect(await r.text()).toBe("");
});
it("Stash 可显式启用内嵌节点并覆盖主机名", async () => {
  const r = await read(
    first,
    "?target=stash&include_tailscale=1&ts_hostname=ios",
  );
  expect(parse(await r.text()).proxies.at(-1).hostname).toBe("ios");
  expect((await read(first, "?ts_hostname=a.b")).status).toBe(400);
});
it("网卡名可留空，非法字符或超长参数返回 400", async () => {
  for (const value of ["", "utun0", "vpn-1.A_b", "x".repeat(63)])
    expect(
      (await read(first, "?target=flclash&ts_interface=" + value)).status,
    ).toBe(200);
  for (const value of ["en%200", "a%0Ab", "a/b", "x".repeat(64)])
    expect(
      (await read(first, "?target=clash&ts_interface=" + value)).status,
    ).toBe(400);
});
it("不同客户端及历史参数别名", async () => {
  for (const name of ["sb", "sing-box", "singbox"]) {
    const r = await read(first, "?type=" + name);
    expect(JSON.parse(await r.text()).outbounds.at(-1).tag).toBe(
      "[LIMI] limited",
    );
  }
  for (const name of ["base64", "uri", "txt"]) {
    const r = await read(first, "?target=" + name);
    expect(
      Buffer.from(await r.text(), "base64")
        .toString()
        .startsWith("trojan://"),
    ).toBe(true);
  }
});
it("工作台不暴露令牌和节点密码，普通成员不能管理平台", async () => {
  const content = await (await app.request("/api/workspace")).text();
  expect(content.includes(first) || content.includes("password")).toBe(false);
  expect(
    (
      await createApp(store.db, 2).request("/api/admin/users", {
        method: "POST",
      })
    ).status,
  ).toBe(403);
  expect((await createApp(store.db).request("/api/workspace")).status).toBe(
    401,
  );
});
it("添加 SOCKS5 链接和修改规则后订阅即时更新", async () => {
  const post = await app.request("/api/sources", {
    method: "POST",
    body: JSON.stringify({
      name: "demo",
      shared: false,
      premium: true,
      links: [{ format: "socks5", url: "socks5://test.invalid:443#sample" }],
    }),
  });
  expect(post.status).toBe(200);
  const put = await app.request("/api/settings", {
    method: "PUT",
    body: JSON.stringify({
      title: "demo",
      port: 8899,
      rules: [{ domain: "example.org", target: "DIRECT" }],
    }),
  });
  expect(put.status).toBe(200);
  const output = parse(await (await read(first)).text());
  expect(output.proxies.at(-1).name).toBe("[DEMO] sample");
  expect(output.rules[0]).toBe("DOMAIN-SUFFIX,example.org,DIRECT");
});
it("策略组与原生规则随设备选择解析，避免引用未下发的节点", async () => {
  const r = await app.request("/api/settings", {
    method: "PUT",
    body: JSON.stringify({
      title: "demo",
      port: 7897,
      rules: [],
      native: "DOMAIN,example.test,__TAILSCALE_PROXY__",
      groups: [
        { name: "Work", domains: ["work.test"], default_target: "direct" },
      ],
    }),
  });
  expect(r.status).toBe(200);
  const plain = parse(await (await read(first)).text());
  expect(plain.rules).toContain("DOMAIN,example.test,DIRECT");
  expect(plain.rules).toContain("DOMAIN-SUFFIX,work.test,Work");
  expect(
    plain["proxy-groups"].find(
      (group: { name: string }) => group.name === "Work",
    ).proxies[0],
  ).toBe("DIRECT");
  const stash = parse(
    await (await read(first, "?client=stash&include_tailscale=yes")).text(),
  );
  expect(stash.rules).toContain("DOMAIN,example.test,[TAIL] tail");
  expect(stash.tun).toBeUndefined();
});
