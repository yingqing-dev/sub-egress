import { lookup } from "node:dns/promises";
import { get } from "node:https";
import { ProxyAgent, request as proxyRequest } from "undici";
import { connect, isIP } from "node:net";
import { connect as secureConnect } from "node:tls";
import ip from "ipaddr.js";
import type { ProxyConfig } from "@egress/contracts";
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
    "User-Agent": "clash.meta/v1.19.29",
    "Accept-Encoding": "identity",
  };
  return new Promise<{ text: string; usage: string }>((resolve, reject) => {
    const request = get(
      {
        host,
        port: url.port || 443,
        path: url.pathname + url.search,
        servername: isIP(url.hostname) ? "" : url.hostname,
        agent: false,
        headers,
        signal: AbortSignal.timeout(12000),
      },
      (response) => {
        if (
          response.statusCode &&
          [301, 302, 303, 307, 308].includes(response.statusCode) &&
          response.headers.location
        ) {
          response.destroy();
          resolve(
            download(
              new URL(response.headers.location, url).href,
              redirects + 1,
            ),
          );
          return;
        }
        if (response.statusCode !== 200) {
          response.destroy();
          reject(Error());
          return;
        }
        let size = 0;
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 4 * 1024 * 1024) response.destroy(Error());
          else chunks.push(chunk);
        });
        response.on("error", reject);
        response.on("end", () =>
          resolve({
            text: Buffer.concat(chunks).toString(),
            usage: String(response.headers["subscription-userinfo"] ?? ""),
          }),
        );
      },
    );
    request.on("error", reject);
  }).catch(async (error) => {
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
      ].includes(error.code)
    )
      throw error;
    const agent = new ProxyAgent({
      uri: proxy,
      requestTls: { servername: url.hostname },
      maxResponseSize: 4 * 1024 * 1024,
    });
    try {
      const pinned = new URL(url);
      pinned.hostname = isIP(host) === 6 ? `[${host}]` : host;
      const response = await proxyRequest(pinned, {
        dispatcher: agent,
        headers,
        signal: AbortSignal.timeout(12000),
      });
      const location = response.headers.location;
      if (
        [301, 302, 303, 307, 308].includes(response.statusCode) &&
        typeof location === "string"
      ) {
        response.body.destroy();
        return download(new URL(location, url).href, redirects + 1);
      }
      if (response.statusCode !== 200) throw Error();
      return {
        text: await response.body.text(),
        usage: String(response.headers["subscription-userinfo"] ?? ""),
      };
    } finally {
      await agent.destroy();
    }
  });
}
export async function load(content: string, fetchSource = download) {
  const raw = content.trim();
  if (!/^https?:\/\//i.test(raw))
    return {
      urls: [],
      proxies: parseSource(raw),
      quota: null,
      status: "local",
      checked: new Date(),
    };
  const urls = [...new Set(raw.split(/\s+/))];
  if (urls.length > 8 || urls.some((url) => !url.startsWith("https://")))
    throw Error();
  const nodes = new Map<string, ProxyConfig>();
  let used = 0,
    total = 0,
    expire: number | undefined;
  let receivedQuota = false;
  for (const url of urls) {
    const { text, usage } = await fetchSource(url);
    for (const proxy of parseSource(text)) {
      if (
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
  if (!nodes.size) throw Error();
  return {
    urls,
    proxies: [...nodes.values()],
    quota: { used, total, expire },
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
      socket.once("error", (error) =>
        finish(/cert|tls|ssl/i.test(error.message) ? "证书异常" : "无法连接"),
      );
    });
  } catch {
    return "不可达";
  }
}
