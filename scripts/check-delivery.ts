import assert from "node:assert/strict";
const testToken = process.env.TEST_SUBSCRIPTION_TOKEN;
if (!testToken) throw Error("需要隔离测试实例的示例订阅令牌");
const origin = "https://test.invalid";
async function check(path: string, status = 200, init: RequestInit = {}) {
  const response = await fetch("http://127.0.0.1:8000" + path, {
    ...init,
    proxy: false,
    headers: { Host: "test.invalid", ...init.headers },
  });
  assert.equal(
    response.status,
    status,
    path.startsWith("/c/") ? "subscription" : path,
  );
  return response;
}
await check("/health");
await check("/api/version");
await check("/api/workspace", 401);
await check("/api/version", 403, { headers: { Host: "wrong.invalid" } });
await check("/api/auth/login", 403, {
  method: "POST",
  headers: { Origin: "https://wrong.invalid" },
});
await check("/api/auth/login", 401, {
  method: "POST",
  body: "{}",
  headers: { Origin: origin, "content-type": "application/json" },
});
const html = await (await check("/")).text();
assert.ok(html.includes('id="app"'));
assert.ok((await (await check("/workspace")).text()) === html);
const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)];
assert.ok(assets.length >= 4);
for (const [, asset] of assets) {
  assert.ok(asset);
  const response = await check(asset);
  assert.ok(!response.headers.get("content-type")?.includes("text/html"));
  assert.ok((await response.bytes()).length > 100);
}
const link = "/c/" + testToken;
for (const target of ["clash", "flclash", "stash", "sing-box", "base64"]) {
  const response = await check(link + "?target=" + target);
  assert.equal(response.headers.get("profile-web-page-url"), origin + "/");
  assert.ok((await response.text()).length > 50);
}
const head = await check(link, 200, { method: "HEAD" });
assert.ok(head.headers.has("profile-title"));
assert.equal(await head.text(), "");
console.log(
  "HTTP, origin, auth, SPA, JS/CSS/icons, 5 subscription targets and HEAD passed",
);
