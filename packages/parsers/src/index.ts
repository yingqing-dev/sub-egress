import { parse } from "yaml";
import { z } from "zod";
const proxy = z
  .looseObject({
    type: z.string().min(1),
    name: z.string().min(1),
    server: z.string().optional(),
    port: z.coerce.number().int().min(1).max(65535).optional(),
  })
  .refine((p) => p.type === "tailscale" || (p.server && p.port));
function uri(line: string) {
  if (line.startsWith("vmess://")) {
    const item = JSON.parse(Buffer.from(line.slice(8), "base64").toString());
    return {
      type: "vmess",
      server: item.add,
      port: item.port,
      name: item.ps || item.add,
      uuid: item.id,
      alterId: Number(item.aid || 0),
      cipher: item.scy || "auto",
      network: item.net,
      tls: item.tls === "tls",
      servername: item.sni || item.host,
      "ws-opts":
        item.net === "ws"
          ? { path: item.path, headers: { Host: item.host } }
          : undefined,
    };
  }
  if (line.startsWith("ss://") && !line.split("#")[0]!.includes("@")) {
    const [encoded, tag] = line.slice(5).split("#");
    const decoded = Buffer.from(encoded!, "base64").toString();
    const split = decoded.lastIndexOf("@");
    if (split < 0) throw Error();
    line =
      "ss://" +
      Buffer.from(decoded.slice(0, split)).toString("base64url") +
      decoded.slice(split) +
      "#" +
      (tag ?? "");
  }
  const u = new URL(line);
  const type = u.protocol === "hy2:" ? "hysteria2" : u.protocol.slice(0, -1);
  if (!["trojan", "ss", "vless", "hysteria2", "anytls"].includes(type))
    throw Error();
  const auth = decodeURIComponent(u.username);
  const parts =
    type === "ss"
      ? u.password
        ? auth + ":" + decodeURIComponent(u.password)
        : Buffer.from(auth, "base64").toString()
      : "";
  if (type === "ss" && !parts.includes(":")) throw Error();
  const param = (key: string) => u.searchParams.get(key) ?? undefined;
  const network = param("type");
  return {
    type,
    name: decodeURIComponent(u.hash.slice(1)) || u.hostname,
    server: u.hostname.replace(/^\[|\]$/g, ""),
    port: Number(u.port || 443),
    ...(type === "ss"
      ? {
          cipher: parts.split(":")[0],
          password: parts.slice(parts.indexOf(":") + 1),
        }
      : type === "vless"
        ? { uuid: auth }
        : { password: auth }),
    sni: u.searchParams.get("sni") ?? undefined,
    tls:
      ["tls", "reality"].includes(param("security") ?? "") ||
      ["trojan", "anytls", "hysteria2"].includes(type),
    network,
    flow: param("flow"),
    alpn: param("alpn")?.split(","),
    "client-fingerprint": param("fp"),
    "skip-cert-verify": ["1", "true"].includes(
      param("insecure") ?? param("allowInsecure") ?? "",
    ),
    "reality-opts": param("pbk")
      ? { "public-key": param("pbk"), "short-id": param("sid") }
      : undefined,
    "ws-opts":
      network === "ws"
        ? { path: param("path"), headers: { Host: param("host") } }
        : undefined,
    "grpc-opts":
      network === "grpc"
        ? { "grpc-service-name": param("serviceName") }
        : undefined,
    obfs: param("obfs"),
    "obfs-password": param("obfs-password"),
  };
}
const countries: Record<string, RegExp> = {
  JP: /日本|东京|大阪|🇯🇵|japan|tokyo|\bjp\b/i,
  US: /美国|洛杉矶|🇺🇸|united states|\bus\b/i,
  HK: /香港|🇭🇰|hong kong|\bhk\b/i,
  SG: /新加坡|狮城|🇸🇬|singapore|\bsg\b/i,
  TW: /台湾|台灣|🇹🇼|taiwan|\btw\b/i,
  DE: /德国|🇩🇪|germany|\bde\b/i,
  GB: /英国|🇬🇧|london|\buk\b/i,
  KR: /韩国|🇰🇷|korea|\bkr\b/i,
};
export function country(name: string) {
  return (
    Object.keys(countries).find((code) => countries[code]!.test(name)) ??
    "OTHER"
  );
}
function normalize(input: unknown): Array<z.infer<typeof proxy>> {
  return z
    .array(proxy)
    .min(1)
    .max(5000)
    .parse(input)
    .map((item) => ({
      ...item,
      country_code: item.country_code ?? country(item.name),
    }));
}
export function parseSource(input: string) {
  let text = input.trim();
  if (/^[a-z0-9+/=_\s-]+$/i.test(text))
    text = Buffer.from(text, "base64").toString();
  if (/^\w+:\/\//.test(text)) return normalize(text.split(/\s+/).map(uri));
  const data = parse(text, { maxAliasCount: 0 });
  if (Array.isArray(data?.outbounds))
    return normalize(
      data.outbounds
        .filter(
          (o: Record<string, unknown>) =>
            o.server &&
            [
              "shadowsocks",
              "trojan",
              "vmess",
              "vless",
              "anytls",
              "hysteria2",
              "socks",
              "tuic",
              "http",
            ].includes(String(o.type)),
        )
        .map((o: Record<string, unknown>) => {
          const tls = o.tls as
            | {
                enabled?: boolean;
                server_name?: string;
                insecure?: boolean;
                alpn?: string[];
                utls?: { fingerprint: string };
                reality?: { public_key: string; short_id: string };
              }
            | undefined;
          const transport = o.transport as
            | {
                type: string;
                path?: string;
                headers?: unknown;
                service_name?: string;
              }
            | undefined;
          return {
            type:
              o.type === "shadowsocks"
                ? "ss"
                : o.type === "socks"
                  ? "socks5"
                  : o.type,
            name: o.tag,
            server: o.server,
            port: o.server_port,
            uuid: o.uuid,
            password: o.password,
            cipher: o.method ?? o.security,
            flow: o.flow,
            username: o.username,
            alterId: o.alter_id,
            tls: tls?.enabled,
            sni: tls?.server_name,
            alpn: tls?.alpn,
            "client-fingerprint": tls?.utls?.fingerprint,
            "skip-cert-verify": tls?.insecure,
            "reality-opts": tls?.reality
              ? {
                  "public-key": tls.reality.public_key,
                  "short-id": tls.reality.short_id,
                }
              : undefined,
            network: transport?.type,
            "ws-opts":
              transport?.type === "ws"
                ? { path: transport.path, headers: transport.headers }
                : undefined,
            "grpc-opts":
              transport?.type === "grpc"
                ? { "grpc-service-name": transport.service_name }
                : undefined,
          };
        }),
    );
  return normalize(data?.proxies ?? data);
}
