import { test, expect } from "bun:test";
import { mkdtempSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  openSQLite,
  seed,
  addFeed,
  currentFeeds,
  history,
  pruneSync,
  accounts,
  token,
  setPlatform,
  platformRows,
} from "@egress/database";
import { openLocal } from "@egress/database/local";
import { parse } from "yaml";
import { createApp } from "./api";
import { regionPlan } from "./agent";

const folder = () => mkdtempSync(join(tmpdir(), "sub-egress-cli-"));
const enable = { code: "TW", action: "enable" } as const;
const disable = { ...enable, action: "disable" } as const;
test("地区缺省、显式关闭、通配与未知旧值", () => {
  expect(regionPlan(undefined, enable).after).toBe("JP,TW");
  expect(regionPlan("", enable).after).toBe("TW");
  expect(regionPlan("jp，jp zz", enable).after).toBe("JP,ZZ,TW");
  expect(regionPlan("ALL", enable).changed).toBe(false);
  expect(regionPlan("*,XX", disable).after).toBe(
    [
      "HK",
      "JP",
      "SG",
      "US",
      "KR",
      "GB",
      "DE",
      "FR",
      "CA",
      "AU",
      "RU",
      "TR",
      "ES",
      "IT",
      "MY",
      "VN",
      "PH",
      "ID",
      "TH",
      "IN",
      "AE",
      "NG",
      "BR",
      "AR",
      "MX",
      "NL",
      "CH",
      "SE",
      "NO",
      "FI",
      "PL",
      "IE",
      "AT",
      "BE",
      "PT",
      "NZ",
      "ZA",
      "UA",
      "IL",
      "SA",
      "EG",
      "PK",
      "BD",
      "KH",
      "LA",
      "MM",
      "MO",
      "CN",
      "XX",
    ].join(","),
  );
});
async function fixture(db: Parameters<typeof seed>[0]) {
  await seed(db);
  const proxy = {
    type: "socks5",
    server: "private.invalid",
    port: 1080,
    country_code: "TW",
  };
  await addFeed(db, {
    name: "demo",
    grants: [1],
    proxies: [
      { ...proxy, name: "TW A" },
      { ...proxy, name: "TW B" },
      { ...proxy, name: "TW M", manual_only: true },
      { ...proxy, name: "TW D", dialer_only: true },
      { ...proxy, name: "JP A", country_code: "JP" },
    ],
  });
  await addFeed(db, {
    name: "premium",
    premium: true,
    proxies: [{ ...proxy, name: "TW P" }],
  });
  const app = createApp(db);
  const key = async (id: number) => {
    const response = await createApp(db, id).request("/api/security/api", {
      method: "POST",
      body: JSON.stringify({ name: "test", days: 1 }),
    });
    return (await response.json()).value as string;
  };
  return { app, admin: await key(1), member: await key(2) };
}
for (const engine of ["SQLite", "PG"])
  test(engine + " 地区 CAS、授权与实际订阅输出逐组比对", async () => {
    const store =
      engine === "SQLite"
        ? openSQLite(join(folder(), "test.db"), true)
        : await openLocal(true);
    try {
      const { app, admin, member } = await fixture(store.db);
      const call = (
        path: string,
        method = "GET",
        body?: unknown,
        match?: string,
        key = admin,
      ) =>
        app.request("/api/" + path, {
          method,
          headers: {
            authorization: "Bearer " + key,
            ...(match ? { "if-match": match } : {}),
          },
          body: JSON.stringify(body),
        });
      const before = await (await call("workspace")).json();
      expect((await call("link")).status).toBe(403);
      expect(
        (await call("admin/regions/preview", "POST", enable, undefined, member))
          .status,
      ).toBe(403);
      expect((await call("admin/regions", "PATCH", enable)).status).toBe(428);
      const plan = await (
        await call("admin/regions/preview", "POST", enable)
      ).json();
      expect(plan.revision).toBe(before.platformRevision);
      const statuses = await Promise.all(
        [1, 2].map(
          async () =>
            (await call("admin/regions", "PATCH", enable, plan.revision))
              .status,
        ),
      );
      expect(statuses.sort()).toEqual([200, 412]);
      expect(
        (await call("admin/platform", "PUT", before.platform, plan.revision))
          .status,
      ).toBe(412);
      const after = await (await call("workspace")).json();
      expect(after.platform).toEqual({ ...before.platform, regions: "JP,TW" });
      expect(
        (
          await call(
            "admin/platform",
            "PUT",
            after.platform,
            after.platformRevision,
          )
        ).status,
      ).toBe(200);
      const [account] = await accounts(store.db, { id: 1 });
      for (const target of ["clash", "flclash", "stash", "sing-box"]) {
        const summary = await (
          await call("subscription/summary?target=" + target)
        ).json();
        expect(JSON.stringify(summary)).not.toContain("private.invalid");
        expect(JSON.stringify(summary)).not.toContain("TW A");
        const actual = parse(
          await (
            await app.request("/c/" + account!.token + "?target=" + target)
          ).text(),
        );
        const groups =
          actual["proxy-groups"] ??
          actual.outbounds.filter((x: any) => x.outbounds);
        expect(summary.groups.map((g: any) => [g.name, g.count])).toEqual(
          groups.map((g: any) => [
            g.name ?? g.tag,
            (g.proxies ?? g.outbounds).length,
          ]),
        );
        expect(
          summary.groups.find((g: any) => g.name.startsWith("[地区·台区]")),
        ).toMatchObject({ count: 3, first: "[动态·台区] 台湾最佳低延迟" });
      }
      const excluded = await (
        await call("subscription/summary", "GET", undefined, undefined, member)
      ).json();
      expect(JSON.stringify(excluded)).not.toContain("台区");
      const [row] = await platformRows(store.db);
      await setPlatform(store.db, { ...row!.value, regions: "*" });
      expect(
        (await call("admin/regions", "PATCH", disable, after.platformRevision))
          .status,
      ).toBe(412);
    } finally {
      await store.close();
    }
  });
test("CLI 登录、查询、跨账号计划隔离、地区确认、测活和随包 Skill", async () => {
  const home = folder();
  const store = openSQLite(join(home, "test.db"), true);
  const { app, admin, member } = await fixture(store.db);
  let legacy = false;
  let refreshCount = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (legacy && path === "/api/capabilities")
        return new Response(null, { status: 403 });
      // Stand in for the remote provider so this test never contacts an external feed.
      if (path === "/api/sources/1" && req.method === "POST") {
        refreshCount++;
        const requestId = new URL(req.url).searchParams.get("requestId");
        return Response.json({
          record: {
            requestId,
            status: "success",
            startedAt: new Date().toISOString(),
            finishedAt: new Date().toISOString(),
            trigger: "manual",
            before: 0,
            after: 1,
            count: 5,
            attempts: [],
          },
        });
      }
      const response = await app.fetch(req);
      if (path !== "/api/workspace" || !response.ok) return response;
      const w = await response.json();
      w.sources[0].remote = true;
      w.sources[0].revision += refreshCount;
      return Response.json(w);
    },
  });
  const url = server.url.origin;
  const run = async (args: string, expected = 0, key?: string) => {
    const proc = Bun.spawn(
      [
        "bun",
        resolve(import.meta.dir, "../../cli/src/main.ts"),
        ...args.split(" "),
      ],
      {
        cwd: home,
        env: { ...process.env, HOME: home, USERPROFILE: home },
        stdin: key ? new Blob([key]) : "ignore",
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const output = await new Response(proc.stdout).text();
    expect(
      output.includes(admin) ||
        output.includes(member) ||
        output.includes("private.invalid"),
    ).toBe(false);
    const result = JSON.parse(output);
    expect([await proc.exited, result.code], args).toEqual([
      expected,
      expect.any(String),
    ]);
    return result;
  };
  try {
    await run("login --server " + url + " --token-stdin", 0, admin);
    expect((await run("status")).data.role).toBe("admin");
    await run("rules check example.org");
    await run("sources list");
    expect((await run("sources list")).data.items[0].code).toBeTruthy();
    expect((await run("sources set-code 1 TEST")).data.code).toBe("TEST");
    const modeResult = await run("sources set-mode 1 proxy-first");
    expect(modeResult.data.downloadMode).toBe("proxy-first");
    expect((await run("sources set-mode 1 proxy-first")).data.changed).toBe(
      false,
    );
    expect((await run("sources show 1 --human")).data.usage.expires).toBe(
      "未知",
    );
    expect((await run("sources history 1")).data.total).toBe(0);
    expect((await run("sources refresh 1")).data.revision).toBe(3);
    expect(refreshCount).toBe(1);
    await run("sources set-mode 1 invalid", 2);
    legacy = true;
    expect((await run("status")).data.protocol).toBe(0);
    await run("sources refresh 1", 6);
    expect(refreshCount).toBe(1);
    legacy = false;
    const nodes = await run("nodes list --region TW");
    expect(nodes.data.total).toBe(5);
    const node = nodes.data.items[0];
    await run("nodes ping --feed " + node.feed + " --index 0 --revision 42", 7);
    await run(
      "nodes ping --feed " +
        node.feed +
        " --index 0 --revision " +
        node.revision,
    );
    const checked = await run("nodes list");
    expect(checked.data.items.filter((n: any) => n.latency)).toHaveLength(1);
    expect((await run("settings list")).data).toMatchObject({
      platform: {
        sourceGroups: true,
        groupNameFlags: false,
        nodeNameFlags: false,
        relayManual: true,
      },
      effective: { sourceGroups: true, relayManual: true },
    });
    expect((await run("settings target stash")).data.platform.target).toBe(
      "stash",
    );
    expect((await run("settings target clash")).data.platform.target).toBe(
      "clash",
    );
    expect((await run("settings interval 24")).data.platform.interval).toBe(24);
    expect((await run("settings interval 12")).data.platform.interval).toBe(12);
    expect((await run("settings ping 0")).data.platform.pingMinutes).toBe(0);
    expect((await run("settings ping 5")).data.platform.pingMinutes).toBe(5);
    expect((await run("providers list")).data).toMatchObject({
      platform: true,
      account: null,
      effective: true,
    });
    expect((await run("providers account disable")).data.effective).toBe(false);
    expect((await run("providers account inherit")).data.account).toBe(null);
    expect((await run("relay list")).data).toMatchObject({
      hops: "HK,TW,SG,KR",
      targets: "JP",
      dynamicGlobal: false,
      relayPremium: true,
      groupNameFlags: false,
      nodeNameFlags: false,
      relayManual: true,
    });
    expect((await run("relay account manual")).data.effective).toBe(true);
    expect((await run("relay account auto")).data.effective).toBe(false);
    expect((await run("relay account inherit")).data.account).toBe(null);
    expect((await run("relay manual disable")).data.relayManual).toBe(false);
    expect((await run("relay manual enable")).data.relayManual).toBe(true);
    expect((await run("flags list")).data).toEqual({
      groupNameFlags: false,
      nodeNameFlags: false,
      scope: "platform",
    });
    expect((await run("flags groups enable")).data.groupNameFlags).toBe(true);
    expect((await run("flags groups disable")).data.groupNameFlags).toBe(false);
    expect((await run("flags nodes enable")).data.nodeNameFlags).toBe(true);
    expect((await run("flags nodes disable")).data.nodeNameFlags).toBe(false);
    await run("relay hops JP", 2);
    expect((await run("relay premium disable")).data.relayPremium).toBe(false);
    expect((await run("relay premium enable")).data.relayPremium).toBe(true);
    const preview = await run("regions enable TW", 10);
    expect(preview.data.count).toBe(2);
    await run("regions disable TW --confirm " + preview.data.planId, 7);
    await run(preview.nextCommand.slice("sub-egress ".length));
    expect((await run("regions enable TW")).data.changed).toBe(false);
    expect(
      (await run("subscription inspect --target base64")).data.supportsGroups,
    ).toBe(false);
    await run(
      "login --profile member --server " + url + " --token-stdin",
      0,
      member,
    );
    await run("status", 2);
    await run("regions enable TW --profile member", 4);
    await run("providers disable --profile member", 4);
    await run("settings target clash --profile member", 4);
    expect((await run("settings list --profile member")).data.platform).toBeTruthy();
    await run("logout --profile member");
    const expired = await run("regions disable TW", 10);
    const planFile = join(
      home,
      ".config/sub-egress/plans",
      expired.data.planId + ".json",
    );
    const plan = JSON.parse(readFileSync(planFile, "utf8"));
    writeFileSync(planFile, JSON.stringify({ ...plan, expires: 0 }));
    await run(expired.nextCommand.slice("sub-egress ".length), 7);
    expect((await run("regions list")).data.configured).toBe("JP,TW");
    await run("logout");
    await run("status", 3);
    await run("skill install");
    const dir = join(home, ".agents/skills/sub-egress");
    expect(existsSync(join(dir, "references/commands.md"))).toBe(true);
    const allStatus = (await run("skill status")).data.targets;
    expect(allStatus.map((t: any) => t.target)).toEqual([
      "agents",
      "claude",
      "codex",
      "agy",
    ]);
    expect(allStatus.find((t: any) => t.target === "agents").current).toBe(
      true,
    );
    await run("skill status --all", 2);
    await run("skill install --all", 2);
    await run("skill uninstall --all", 2);
    await run("skill uninstall --target agents --force", 2);
    expect((await run("doctor")).data.expectedBin).toBe(
      join(home, ".local/bin/sub-egress"),
    );
    writeFileSync(join(dir, "SKILL.md"), "local");
    await run("skill install", 7);
    expect(readFileSync(join(dir, "SKILL.md"), "utf8")).toBe("local");
    await run("skill install --force");
    expect(readFileSync(join(dir, "SKILL.md"), "utf8")).not.toBe("local");
    expect(
      (await run("skill uninstall --target agents")).data.uninstalled,
    ).toBe(true);
    expect(existsSync(dir)).toBe(false);
    await run("login --server http://example.org --token-stdin", 2, token());
  } finally {
    server.stop(true);
    store.close();
  }
}, 30000);

for (const engine of ["SQLite", "PG"])
  test(
    engine + " 来源预检、去重、隔离、历史和清理",
    async () => {
      const store =
        engine === "SQLite"
          ? openSQLite(join(folder(), "sync.db"), true)
          : await openLocal(true);
      try {
        const { app, admin, member } = await fixture(store.db);
        const [source] = await addFeed(store.db, {
          owner: 1,
          name: "source",
          urls: [{ url: "https://127.0.0.1/private-secret", format: "auto" }],
          proxies: [],
        });
        const id = source!.id,
          key = crypto.randomUUID();
        const call = (
          path: string,
          method = "GET",
          body?: unknown,
          token = admin,
        ) =>
          app.request("/api/sources/" + path, {
            method,
            headers: { authorization: "Bearer " + token },
            body: JSON.stringify(body),
          });
        const diag = id + "/diagnostics";
        expect(source?.downloadMode).toBe("direct-first");
        const mode = { downloadMode: "proxy-first", revision: 0 };
        expect((await call(String(id), "PUT", mode, member)).status).toBe(403);
        expect(
          (await call(String(id), "PUT", { ...mode, downloadMode: "invalid" }))
            .status,
        ).toBe(400);
        expect((await call(String(id), "PUT", mode)).status).toBe(200);
        expect((await call(String(id), "PUT", mode)).status).toBe(409);
        expect((await currentFeeds(store.db, id))[0]?.downloadMode).toBe(
          "proxy-first",
        );
        expect((await call(diag, "GET", undefined, member)).status).toBe(403);
        const probe = await call("probe?diagnostics=1", "POST", {
          id,
          revision: 1,
          links: [{ index: 0, format: "auto" }],
        });
        expect(probe.status).toBe(400);
        const content = await probe.text();
        expect(content).toContain("ADDRESS_BLOCKED");
        expect(JSON.parse(content).attempts[0].route).toBe("proxy");
        expect(content).not.toContain("private-secret");
        expect((await currentFeeds(store.db, id))[0]?.checked).toBeNull();
        expect((await (await call(diag)).json()).total).toBe(0);
        const submit = async () =>
          (await call(id + "?requestId=" + key, "POST")).json();
        const first = await submit();
        expect(first.record.status).toBe("failed");
        expect(first.record.attempts[0].route).toBe("proxy");
        expect(await submit()).toEqual(first);
        expect(
          (await (await call(diag + "?requestId=" + key)).json()).items,
        ).toEqual([first.record]);
        for (let i = 0; i < 31; i++)
          await call(id + "?requestId=" + crypto.randomUUID(), "POST");
        const page = await (await call(diag + "?offset=1&limit=2")).json();
        expect(page.total).toBe(30);
        expect(page.items.length).toBe(2);
        await pruneSync(store.db, Date.now() + 31 * 86400000);
        expect((await history(store.db, id, 1)).total).toBe(0);
        await submit();
        expect((await call(String(id), "DELETE")).ok).toBe(true);
        expect((await history(store.db, id, 1)).total).toBe(0);
      } finally {
        await store.close();
      }
    },
    30000,
  );
