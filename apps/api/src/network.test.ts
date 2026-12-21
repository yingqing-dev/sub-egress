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
