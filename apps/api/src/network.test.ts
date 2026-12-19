import { afterEach, expect, it, spyOn } from "bun:test";
import { download } from "./network";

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
