import { afterEach, expect, it, spyOn } from "bun:test";
import { download, load } from "./network";
import { newSource } from "@egress/contracts";

it("订阅源只收格式匹配的链接，不接收文本、文件和重复地址", () => {
  const draft = { name: "demo", shared: false, premium: false };
  expect(
    newSource.safeParse({ ...draft, content: "proxies: []" }).success,
  ).toBe(false);
  for (const url of [
    "proxies: []",
    '{"outbounds":[]}',
    "file:///demo",
    "http://example.invalid",
    "socks5://example.invalid:1080",
    "https://example.invalid\nhttps://two.invalid",
  ]) {
    expect(
      newSource.safeParse({ ...draft, links: [{ format: "clash", url }] })
        .success,
    ).toBe(false);
  }
  const link = { format: "clash", url: source };
  expect(newSource.safeParse({ ...draft, links: [link, link] }).success).toBe(
    false,
  );
  expect(
    newSource.safeParse({
      ...draft,
      links: [{ format: "socks5", url: "socks5://example.invalid" }],
    }).success,
  ).toBe(false);
});

it("同一来源按各自格式合并，SOCKS5 不发起下载", async () => {
  const formats: string[] = [];
  const result = await load(
    [
      { format: "clash", url: source },
      { format: "sing-box", url: source + "/json" },
      { format: "base64", url: source + "/encoded" },
      { format: "socks5", url: "socks5://edge.invalid:1080#direct" },
    ],
    async (_, format) => {
      formats.push(format!);
      const text =
        format === "clash"
          ? "proxies: [{name: first, type: socks5, server: a.invalid, port: 1080}]"
          : format === "sing-box"
            ? JSON.stringify({
                outbounds: [
                  {
                    tag: "second",
                    type: "socks",
                    server: "b.invalid",
                    server_port: 1080,
                  },
                ],
              })
            : Buffer.from("socks5://c.invalid:1080#third").toString("base64");
      return { text, usage: "" };
    },
  );
  expect(formats).toEqual(["clash", "sing-box", "base64"]);
  expect(result.proxies.map((p) => p.name)).toEqual([
    "first",
    "second",
    "third",
    "direct",
  ]);
  await expect(
    load([{ format: "sing-box", url: source }], async () => ({
      text: "proxies: []",
      usage: "",
    })),
  ).rejects.toThrow();
});

const originalProxy = process.env.SUBSCRIPTION_SYNC_PROXY;
const proxy = "http://proxy.invalid:8080";
const source = "https://1.1.1.1/subscription";
afterEach(() => {
  if (originalProxy === undefined) delete process.env.SUBSCRIPTION_SYNC_PROXY;
  else process.env.SUBSCRIPTION_SYNC_PROXY = originalProxy;
});

it("直连失败后仅通过指定代理重试，保留流量头", async () => {
  process.env.SUBSCRIPTION_SYNC_PROXY = proxy;
  using request = spyOn(globalThis, "fetch");
  request
    .mockRejectedValueOnce(Object.assign(Error(), { code: "ECONNRESET" }))
    .mockResolvedValueOnce(
      new Response("data", {
        headers: { "subscription-userinfo": "total=12" },
      }),
    );
  expect(await download(source)).toEqual({ text: "data", usage: "total=12" });
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[0]?.[1]).toMatchObject({
    proxy: false,
    redirect: "manual",
    headers: { Host: "1.1.1.1" },
  });
  expect(request.mock.calls[1]?.[1]).toMatchObject({
    proxy: { url: proxy, respectNoProxy: false },
  });
});

it("证书错误不通过代理重试，重定向重新校验目标地址", async () => {
  process.env.SUBSCRIPTION_SYNC_PROXY = proxy;
  using request = spyOn(globalThis, "fetch");
  request.mockRejectedValueOnce(
    Object.assign(Error(), { code: "CERT_HAS_EXPIRED" }),
  );
  await expect(download(source)).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(1);
  request.mockResolvedValueOnce(Response.redirect("https://127.0.0.1/"));
  await expect(download(source)).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(2);
});

it("下载响应超过 4 MiB 时拒绝", async () => {
  using request = spyOn(globalThis, "fetch");
  request.mockResolvedValueOnce(
    new Response(new Uint8Array(4 * 1024 * 1024 + 1)),
  );
  await expect(download(source)).rejects.toThrow();
});

it("诊断保留双重失败，拒绝未展开的代理且不泄露凭据", async () => {
  using request = spyOn(globalThis, "fetch");
  request.mockRejectedValue(
    Object.assign(Error("private-secret"), { code: "ECONNRESET" }),
  );
  for (const value of ["$(GITHUB_PROXY)", proxy]) {
    process.env.SUBSCRIPTION_SYNC_PROXY = value;
    const trace: import("@egress/contracts").SyncAttempt[] = [];
    await expect(download(source, "auto", 0, trace)).rejects.toThrow();
    expect(trace.map((t) => t.code)).toEqual([
      "CONNECT_FAILED",
      value === proxy ? "CONNECT_FAILED" : "INVALID_PROXY",
    ]);
    expect(JSON.stringify(trace)).not.toContain("private-secret");
    expect(trace[1]?.route).toBe("proxy");
  }
});
it("HTTP 拒绝不回退代理，区分链接和错误状态", async () => {
  using request = spyOn(globalThis, "fetch");
  for (const status of [403, 429]) {
    request.mockResolvedValueOnce(new Response("secret", { status }));
    const trace: import("@egress/contracts").SyncAttempt[] = [];
    await expect(download(source, "auto", 0, trace, 1)).rejects.toThrow();
    expect(trace).toMatchObject([
      { linkIndex: 1, httpStatus: status, stage: "http", code: "HTTP_STATUS" },
    ]);
  }
});

it("直连超时后代理成功，保留耗时和无节点错误", async () => {
  process.env.SUBSCRIPTION_SYNC_PROXY = proxy;
  using request = spyOn(globalThis, "fetch");
  request
    .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"))
    .mockResolvedValueOnce(new Response("proxies: []"));
  const trace: import("@egress/contracts").SyncAttempt[] = [];
  await expect(
    load([{ url: source, format: "clash" }], download, trace),
  ).rejects.toThrow();
  expect(trace.slice(0, 2).map((t) => [t.route, t.code])).toEqual([
    ["direct", "TIMEOUT"],
    ["proxy", "OK"],
  ]);
  expect(trace.at(-1)?.stage).toBe("parse");
});

it("多链接部分失败时标明失败链接，响应内容不进入诊断", async () => {
  using request = spyOn(globalThis, "fetch");
  request
    .mockResolvedValueOnce(
      new Response(
        "proxies: [{name: first, type: socks5, server: a.invalid, port: 1080}]",
      ),
    )
    .mockResolvedValueOnce(new Response("private-secret", { status: 403 }));
  const attempts: import("@egress/contracts").SyncAttempt[] = [];
  await expect(
    load(
      [
        { format: "clash", url: source },
        { format: "clash", url: source + "/next" },
      ],
      download,
      attempts,
    ),
  ).rejects.toThrow();
  expect(attempts.at(-1)).toMatchObject({ linkIndex: 1, httpStatus: 403 });
  expect(JSON.stringify(attempts)).not.toContain("private-secret");
});

it("代理优先直接走代理，重定向仍保留策略，连接失败才回退", async () => {
  process.env.SUBSCRIPTION_SYNC_PROXY = proxy;
  using request = spyOn(globalThis, "fetch");
  request
    .mockResolvedValueOnce(Response.redirect(source + "/next"))
    .mockRejectedValueOnce(Object.assign(Error(), { code: "ECONNREFUSED" }))
    .mockResolvedValueOnce(new Response("ok"));
  const attempts: import("@egress/contracts").SyncAttempt[] = [];
  await download(source, "auto", 0, attempts, 0, "proxy-first");
  expect(attempts.map((a) => a.route)).toEqual(["proxy", "proxy", "direct"]);
  expect(
    request.mock.calls.map((c) => !!(c[1] && "proxy" in c[1] && c[1].proxy)),
  ).toEqual([true, true, false]);
});
it("仅代理无配置时不直连，仅直连不会使用代理", async () => {
  using request = spyOn(globalThis, "fetch");
  delete process.env.SUBSCRIPTION_SYNC_PROXY;
  await expect(
    download(source, "auto", 0, [], 0, "proxy-only"),
  ).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(new Response("ok"));
  await download(source, "auto", 0, [], 0, "proxy-first");
  expect(request.mock.calls[0]?.[1]).toMatchObject({ proxy: false });
  process.env.SUBSCRIPTION_SYNC_PROXY = proxy;
  request.mockRejectedValue(Object.assign(Error(), { code: "ECONNRESET" }));
  for (const mode of ["proxy-only", "direct-only"] as const)
    await expect(download(source, "auto", 0, [], 0, mode)).rejects.toThrow();
  expect(
    request.mock.calls.map((c) => !!(c[1] && "proxy" in c[1] && c[1].proxy)),
  ).toEqual([false, true, false]);
});
it("代理优先不因证书错误、HTTP 拒绝而直连", async () => {
  process.env.SUBSCRIPTION_SYNC_PROXY = proxy;
  using request = spyOn(globalThis, "fetch");
  request
    .mockRejectedValueOnce(Object.assign(Error(), { code: "CERT_HAS_EXPIRED" }))
    .mockResolvedValueOnce(new Response("", { status: 403 }));
  for (let i = 0; i < 2; i++)
    await expect(
      download(source, "auto", 0, [], 0, "proxy-first"),
    ).rejects.toThrow();
  expect(
    request.mock.calls.map((c) => !!(c[1] && "proxy" in c[1] && c[1].proxy)),
  ).toEqual([true, true]);
});
