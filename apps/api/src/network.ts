import { lookup } from "node:dns/promises";
import { connect, isIP } from "node:net";
import { connect as secureConnect } from "node:tls";
import ip from "ipaddr.js";
import {
  sourceLinks,
  type SourceLink,
  type ProxyConfig,
} from "@egress/contracts";
import { parseSource } from "@egress/parsers";

async function address(host: string) {
  const name = host.replace(/^\[|\]$/g, "");
  if (!name || name.endsWith(".invalid")) throw Error();
  const answers = await lookup(name, { all: true });
  if (
    !answers[0] ||
    answers.some((answer) => ip.process(answer.address).range() !== "unicast")
  )
    throw Error();
  return answers[0].address;
}
export async function download(
  raw: string,
  format: SourceLink["format"] = "auto",
  redirects = 0,
): Promise<{ text: string; usage: string }> {
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    redirects > 3
  )
    throw Error();
  const host = await address(url.hostname);
  const headers = {
    Host: url.host,
    "User-Agent":
      format === "sing-box"
        ? "sing-box"
        : format === "base64"
          ? "v2rayN"
          : "clash.meta/v1.19.29",
    "Accept-Encoding": "identity",
  };
  const pinned = new URL(url);
  pinned.hostname = isIP(host) === 6 ? `[${host}]` : host;
  const request = (proxy?: string) =>
    fetch(pinned, {
      headers,
      redirect: "manual",
      proxy: proxy ? { url: proxy, respectNoProxy: false } : false,
      tls: { servername: url.hostname.replace(/^\[|\]$/g, "") },
      keepalive: false,
      signal: AbortSignal.timeout(12000),
    });
  const response = await request().catch((error) => {
    const proxy = process.env.SUBSCRIPTION_SYNC_PROXY;
    if (
      !proxy ||
      ![
        "ECONNRESET",
        "ETIMEDOUT",
        "ECONNREFUSED",
        "ENETUNREACH",
        "EHOSTUNREACH",
        "ABORT_ERR",
        "TimeoutError",
        "ConnectionRefused",
        "ConnectionClosed",
      ].includes(error.name === "TimeoutError" ? error.name : error.code)
    )
      throw error;
    return request(proxy);
  });
  if (response.status !== 200) {
    await response.body?.cancel();
    const location = response.headers.get("location");
    if (location && [301, 302, 303, 307, 308].includes(response.status))
      return download(new URL(location, url).href, format, redirects + 1);
    throw Error();
  }
  if (!response.body) throw Error();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 4 * 1024 * 1024) throw Error();
    chunks.push(chunk);
  }
  return {
    text: Buffer.concat(chunks).toString(),
    usage: response.headers.get("subscription-userinfo") ?? "",
  };
}
export async function load(links: SourceLink[], fetchSource = download) {
  const urls = sourceLinks.parse(links);
  const nodes = new Map<string, ProxyConfig>();
  let used = 0,
    total = 0,
    expire: number | undefined;
  let receivedQuota = false;
  for (const { url, format } of urls) {
    const { text, usage } =
      format === "socks5"
        ? { text: url, usage: "" }
        : await fetchSource(url, format);
    for (const proxy of parseSource(text, format)) {
      if (
        format !== "socks5" &&
        /流量|重置|到期|官网|最新地址|获取最新|注意:|通知|TG群|频道|不推荐|expire|traffic|reset|website|telegram|notice|info/i.test(
          proxy.name,
        )
      )
        continue;
      const key = JSON.stringify([
        proxy.type,
        proxy.server,
        proxy.port,
        proxy.name,
      ]);
      if (!nodes.has(key)) nodes.set(key, proxy);
      if (nodes.size > 5000) throw Error();
    }
    if (receivedQuota || !usage) continue;
    const fields = Object.fromEntries(
      [...usage.matchAll(/(upload|download|total|expire)\s*=\s*(\d+)/gi)].map(
        (match) => [match[1]!.toLowerCase(), Number(match[2])],
      ),
    );
    receivedQuota = Object.keys(fields).length > 0;
    total = fields.total ?? 0;
    used = (fields.upload ?? 0) + (fields.download ?? 0);
    if (fields.expire) expire = fields.expire;
  }
  if (!nodes.size) throw Error("NO_USABLE_NODES");
  return {
    urls,
    proxies: [...nodes.values()],
    quota: receivedQuota ? { used, total, expire } : null,
    checked: new Date(),
    status: "healthy",
  };
}
export async function measure(proxy: ProxyConfig) {
  if (
    !proxy.server ||
    !proxy.port ||
    ["tailscale", "hysteria2", "tuic"].includes(proxy.type)
  )
    return "不支持 TCP 测活";
  const start = performance.now();
  try {
    const host = await address(proxy.server);
    const port = proxy.port;
    const tls =
      !proxy["skip-cert-verify"] &&
      !proxy["reality-opts"] &&
      (proxy.tls || ["trojan", "anytls", "https"].includes(proxy.type));
    return await new Promise<string>((resolve) => {
      const socket = tls
        ? secureConnect({
            host,
            port,
            servername: String(proxy.sni || proxy.servername || proxy.server),
          })
        : connect({ host, port });
      const finish = (value: string) => {
        socket.destroy();
        resolve(value);
      };
      socket.setTimeout(3000, () => finish("超时"));
      socket.once(tls ? "secureConnect" : "connect", () =>
        finish(Math.round(performance.now() - start) + " ms"),
      );
      socket.once("error", (error: Error) =>
        finish(/cert|tls|ssl/i.test(error.message) ? "证书异常" : "无法连接"),
      );
    });
  } catch {
    return "不可达";
  }
}
