import type { ProxyConfig } from "@egress/contracts";
export function outbound(proxy: ProxyConfig) {
  const reality = proxy["reality-opts"] as Record<string, string> | undefined;
  const ws = proxy["ws-opts"] as Record<string, unknown> | undefined;
  const grpc = proxy["grpc-opts"] as Record<string, unknown> | undefined;
  const fingerprint =
    proxy["client-fingerprint"] || (reality ? "chrome" : undefined);
  const tls =
    proxy.tls ||
    reality ||
    ["trojan", "anytls", "hysteria2", "tuic"].includes(proxy.type)
      ? {
          enabled: true,
          server_name: proxy.sni || proxy.servername || proxy.server,
          insecure: !!proxy["skip-cert-verify"],
          alpn: proxy.alpn,
          utls: fingerprint ? { enabled: true, fingerprint } : undefined,
          reality: reality
            ? {
                enabled: true,
                public_key: reality["public-key"],
                short_id: reality["short-id"],
              }
            : undefined,
        }
      : undefined;
  const transport =
    proxy.network === "ws"
      ? { type: "ws", path: ws?.path, headers: ws?.headers }
      : proxy.network === "grpc"
        ? { type: "grpc", service_name: grpc?.["grpc-service-name"] }
        : undefined;
  const type =
    proxy.type === "ss"
      ? "shadowsocks"
      : proxy.type === "socks5"
        ? "socks"
        : proxy.type;
  return {
    type,
    tag: proxy.name,
    server: proxy.server,
    server_port: proxy.port,
    ...(["vmess", "vless", "tuic"].includes(type) ? { uuid: proxy.uuid } : {}),
    ...(!["vmess", "vless"].includes(type) ? { password: proxy.password } : {}),
    ...(type === "shadowsocks" ? { method: proxy.cipher } : {}),
    ...(type === "vmess"
      ? { security: proxy.cipher || "auto", alter_id: proxy.alterId ?? 0 }
      : {}),
    ...(type === "vless" ? { flow: proxy.flow } : {}),
    ...(type === "socks" || type === "http"
      ? { username: proxy.username }
      : {}),
    ...(type === "hysteria2" && proxy.obfs
      ? { obfs: { type: proxy.obfs, password: proxy["obfs-password"] } }
      : {}),
    tls,
    transport,
  };
}
export function params(proxy: ProxyConfig) {
  const query = new URLSearchParams({
    sni: String(proxy.sni || proxy.servername || proxy.server),
  });
  if (proxy.tls) query.set("security", "tls");
  const reality = proxy["reality-opts"] as Record<string, string> | undefined;
  if (reality) {
    query.set("security", "reality");
    query.set("pbk", reality["public-key"] ?? "");
    query.set("sid", reality["short-id"] ?? "");
  }
  if (proxy["skip-cert-verify"]) query.set("insecure", "1");
  if (Array.isArray(proxy.alpn)) query.set("alpn", proxy.alpn.join(","));
  const ws = proxy["ws-opts"] as
    { path?: string; headers?: { Host?: string } } | undefined;
  const grpc = proxy["grpc-opts"] as Record<string, string> | undefined;
  for (const [key, value] of Object.entries({
    fp: proxy["client-fingerprint"],
    flow: proxy.flow,
    type: proxy.network,
    path: ws?.path,
    host: ws?.headers?.Host,
    serviceName: grpc?.["grpc-service-name"],
    obfs: proxy.obfs,
    "obfs-password": proxy["obfs-password"],
  }))
    if (value) query.set(key, String(value));
  return query;
}
