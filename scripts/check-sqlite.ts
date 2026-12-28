import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve, join } from "node:path";
import { randomBytes } from "node:crypto";
import rootPackage from "../package.json" with { type: "json" };

const executable = resolve(
  process.argv.slice(2).find((a) => a !== "--with-cli") ?? "dist/sub-egress",
);
const directory = mkdtempSync(join(tmpdir(), "sub-egress 验证-"));
const port = "18210";
const origin = "http://127.0.0.1:" + port;
const spawn = () =>
  Bun.spawn([executable, "--no-open"], {
    cwd: directory,
    env: { DATA_DIR: directory, PORT: port, PREVIEW: "1" },
    stderr: "inherit",
  });
const request = (path: string, data?: unknown, cookie = "", source = origin) =>
  fetch(origin + path, {
    proxy: false,
    method: data ? "POST" : "GET",
    headers: { origin: source, cookie, "content-type": "application/json" },
    body: JSON.stringify(data),
  });
async function start() {
  const child = spawn();
  for (let attempt = 0; attempt < 100; attempt++) {
    await Bun.sleep(50);
    if (child.exitCode !== null) throw Error("进程启动失败");
    if (
      await request("/health").then(
        (response) => response.ok,
        () => false,
      )
    )
      return child;
  }
  child.kill();
  throw Error("服务未就绪");
}
let child = await start();
try {
  const html = await (await request("/setup")).text();
  assert.deepEqual(await (await request("/api/version")).json(), {
    version: rootPackage.version,
  });
  assert.ok(html.includes('id="app"'));
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)];
  assert.ok(assets.length >= 4);
  for (const [, asset] of assets) {
    const response = await request(asset!);
    assert.ok(
      response.ok &&
        !response.headers.get("content-type")?.includes("text/html"),
    );
  }
  assert.equal((await request("/api/workspace")).status, 401);
  const code = readFileSync(join(directory, "setup-code"), "utf8").trim();
  const login = {
    username: "tester",
    password: randomBytes(20).toString("hex"),
  };
  const setup = { ...login, code };
  assert.equal((await request("/api/auth/setup", login)).status, 400);
  assert.equal(
    (await request("/api/auth/setup", { ...login, code: "wrong" })).status,
    403,
  );
  assert.equal(
    (await request("/api/auth/setup", setup, "", "https://test.invalid"))
      .status,
    403,
  );
  const responses = await Promise.all([
    request("/api/auth/setup", setup),
    request("/api/auth/setup", setup),
  ]);
  assert.equal(responses.filter((response) => response.ok).length, 1);
  const cookie = responses
    .find((response) => response.ok)!
    .headers.get("set-cookie")!
    .split(";")[0]!;
  const source = {
    name: "本地验证",
    links: [
      {
        format: "socks5",
        url: "socks5://edge.invalid:443#example-subscription",
      },
    ],
    shared: false,
    premium: false,
  };
  assert.equal((await request("/api/sources", source, cookie)).status, 200);
  const cli = resolve(dirname(executable), "sub-egress-cli");
  if (process.argv.includes("--with-cli")) {
    const key = (await (
      await request(
        "/api/security/api",
        { name: "isolated-test", days: 1 },
        cookie,
      )
    ).json()) as { value: string };
    function command(
      binary: string,
      args: string[],
      expected = 0,
      input?: string,
    ) {
      const child = Bun.spawnSync([binary, ...args], {
        cwd: directory,
        env: {
          HOME: directory,
          PATH: process.env.PATH,
          DB_PROVIDER: "invalid",
        },
        stdin: input ? Buffer.from(input) : "ignore",
        timeout: 15000,
      });
      const stdout = child.stdout.toString();
      assert.ok(
        !stdout.includes(key.value) &&
          !child.stderr.toString().includes(key.value),
      );
      const result = JSON.parse(stdout);
      assert.equal(child.exitCode, expected, result.code);
      return result;
    }
    command(cli, ["login", "--server", origin, "--token-stdin"], 0, key.value);
    assert.equal(command(executable, ["status"]).data.role, "admin");
    assert.equal(
      command(cli, ["rules", "check", "example.org"]).data.prediction,
      true,
    );
    const plan = command(cli, ["regions", "enable", "TW"], 10);
    const confirmed = command(executable, plan.nextCommand.split(" ").slice(1));
    assert.equal(confirmed.data.verified, true);
    assert.equal(confirmed.data.generated, false);
    assert.equal(command(cli, ["regions", "enable", "TW"]).data.changed, false);
    assert.equal(
      command(cli, ["subscription", "inspect", "--target", "stash"]).data
        .target,
      "stash",
    );
    command(cli, ["logout"]);
    command(executable, ["status"], 3);
  }
  const link = (await (
    await request("/api/link", undefined, cookie)
  ).json()) as { path: string };
  assert.ok(link.path.startsWith("/c/"));
  for (const target of ["clash", "flclash", "stash", "sing-box", "base64"]) {
    const response = await request(link.path + "?target=" + target);
    assert.ok(response.ok && (await response.text()).length > 50, target);
  }
  const head = await fetch(origin + link.path, {
    method: "HEAD",
    proxy: false,
  });
  assert.ok(head.ok && head.headers.has("profile-title"));
  const share = (settings: unknown) =>
    fetch(origin + "/api/admin/sharing", {
      proxy: false,
      method: "PUT",
      headers: { origin, cookie, "content-type": "application/json" },
      body: JSON.stringify(settings),
    });
  const settings = {
    host: "127.0.0.1",
    port: 18212,
    external: "https://share.invalid",
  };
  assert.equal((await share({ ...settings, host: "0.0.0.0" })).status, 400);
  assert.equal((await share(settings)).status, 200);
  const shared = (path: string, method = "GET") =>
    fetch("http://127.0.0.1:18212" + path, { proxy: false, method });
  for (const path of [
    "/",
    "/setup",
    "/api/auth/options",
    "/api/workspace",
    "/health",
  ])
    assert.equal((await shared(path)).status, 404);
  assert.equal((await shared(link.path, "POST")).status, 404);
  assert.equal(
    (await shared(link.path, "HEAD")).headers.get("profile-web-page-url"),
    settings.external + "/",
  );
  assert.ok((await shared(link.path)).ok);
  const member = await request(
    "/api/admin/users",
    { username: "member" },
    cookie,
  );
  assert.ok(
    member.ok &&
      !!((await member.json()) as { initialPassword: string }).initialPassword,
  );
  const memberLink =
    "/c/" +
    (
      (await (
        await request("/api/admin/users/2/token", undefined, cookie)
      ).json()) as { token: string }
    ).token;
  assert.ok(
    !(await (await shared(memberLink)).text()).includes("edge.invalid"),
  );
  for (const enabled of [false, true]) {
    const response = await fetch(origin + "/api/admin/users/2", {
      proxy: false,
      method: "PUT",
      headers: { origin, cookie, "content-type": "application/json" },
      body: JSON.stringify({ enabled }),
    });
    assert.ok(response.ok);
    assert.equal((await shared(memberLink)).status, enabled ? 200 : 403);
  }
  child.kill();
  await child.exited;
  child = await start();
  assert.ok((await shared(link.path)).ok);
  assert.equal((await share(null)).status, 200);
  await assert.rejects(shared(link.path));
  assert.equal((await request("/api/auth/setup", setup)).status, 401);
  assert.equal((await request("/api/auth/login", login)).status, 200);
  assert.equal(
    (await request("/api/workspace", undefined, cookie)).status,
    200,
  );
  assert.ok((await (await request(link.path)).text()).includes("edge.invalid"));
  console.log(
    "SQLite 首建、并发保护、登录、资源、五种订阅、HEAD、重启持久化通过",
  );
} finally {
  child.kill();
  await child.exited;
}
