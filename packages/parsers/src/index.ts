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
  if (u.protocol === "socks5:")
    return {
      type: "socks5",
      name: decodeURIComponent(u.hash.slice(1)) || u.hostname,
      server: u.hostname.replace(/^\[|\]$/g, ""),
      port: Number(u.port),
      username: decodeURIComponent(u.username) || undefined,
      password: decodeURIComponent(u.password) || undefined,
    };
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
const countries: [string, RegExp, string][] = [
  ["HK", /香港|\bhong ?kong\b/i, "🇭🇰"],
  ["JP", /日本|东京|大阪|\b(japan|tokyo|osaka)\b/i, "🇯🇵"],
  ["TW", /台湾|台灣|\b(taiwan|taipei)\b/i, "🇹🇼"],
  ["SG", /新加坡|狮城|\bsingapore\b/i, "🇸🇬"],
  [
    "US",
    /美国|洛杉矶|\b(united states|usa|america|los angeles|new york)\b|\bu\.s\./i,
    "🇺🇸",
  ],
  ["KR", /韩国|\b(korea|seoul)\b/i, "🇰🇷"],
  ["GB", /英国|\b(united kingdom|london|uk)\b/i, "🇬🇧"],
  ["DE", /德国|\b(germany|frankfurt)\b/i, "🇩🇪"],
  ["FR", /法国|\b(france|paris)\b/i, "🇫🇷"],
  ["CA", /加拿大|\bcanada\b/i, "🇨🇦"],
  ["AU", /澳大利亚|\b(australia|sydney)\b/i, "🇦🇺"],
  ["RU", /俄罗斯|\b(russia|moscow)\b/i, "🇷🇺"],
  ["TR", /土耳其|\bturkey\b/i, "🇹🇷"],
  ["ES", /西班牙|\bspain\b/i, "🇪🇸"],
  ["IT", /意大利|\bitaly\b/i, "🇮🇹"],
  ["MY", /马来西亚|\bmalaysia\b/i, "🇲🇾"],
  ["VN", /越南|\bvietnam\b/i, "🇻🇳"],
  ["PH", /菲律宾|\bphilippines\b/i, "🇵🇭"],
  ["ID", /印尼|\bindonesia\b/i, "🇮🇩"],
  ["TH", /泰国|\bthailand\b/i, "🇹🇭"],
  ["IN", /印度|\bindia\b/i, "🇮🇳"],
  ["AE", /迪拜|阿联酋|\b(uae|dubai)\b/i, "🇦🇪"],
  ["NG", /尼日利亚|\bnigeria\b/i, "🇳🇬"],
  ["BR", /巴西|\bbrazil\b/i, "🇧🇷"],
  ["AR", /阿根廷|\bargentina\b/i, "🇦🇷"],
  ["MX", /墨西哥|\bmexico\b/i, "🇲🇽"],
  ["NL", /荷兰|\b(netherlands|holland|amsterdam)\b/i, "🇳🇱"],
  ["CH", /瑞士|\b(switzerland|zurich)\b/i, "🇨🇭"],
  ["SE", /瑞典|\b(sweden|stockholm)\b/i, "🇸🇪"],
  ["NO", /挪威|\b(norway|oslo)\b/i, "🇳🇴"],
  ["FI", /芬兰|\b(finland|helsinki)\b/i, "🇫🇮"],
  ["PL", /波兰|\b(poland|warsaw)\b/i, "🇵🇱"],
  ["IE", /爱尔兰|\b(ireland|dublin)\b/i, "🇮🇪"],
  ["AT", /奥地利|\b(austria|vienna)\b/i, "🇦🇹"],
  ["BE", /比利时|\b(belgium|brussels)\b/i, "🇧🇪"],
  ["PT", /葡萄牙|\b(portugal|lisbon)\b/i, "🇵🇹"],
  ["NZ", /新西兰|\b(new zealand|auckland)\b/i, "🇳🇿"],
  ["ZA", /南非|\b(south africa|johannesburg)\b/i, "🇿🇦"],
  ["UA", /乌克兰|\b(ukraine|kyiv|kiev)\b/i, "🇺🇦"],
  ["IL", /以色列|\b(israel|tel aviv)\b/i, "🇮🇱"],
  ["SA", /沙特|\b(saudi|riyadh)\b/i, "🇸🇦"],
  ["EG", /埃及|\b(egypt|cairo)\b/i, "🇪🇬"],
  ["PK", /巴基斯坦|\b(pakistan|karachi)\b/i, "🇵🇰"],
  ["BD", /孟加拉|\b(bangladesh|dhaka)\b/i, "🇧🇩"],
  ["KH", /柬埔寨|\b(cambodia|phnom penh)\b/i, "🇰🇭"],
  ["LA", /老挝|\b(laos|vientiane)\b/i, "🇱🇦"],
  ["MM", /缅甸|\b(myanmar|burma|yangon)\b/i, "🇲🇲"],
  ["MO", /澳门|\b(macau|macao)\b/i, "🇲🇴"],
  ["CN", /中国|大陆|\b(china|beijing|shanghai)\b/i, "🇨🇳"],
];
export function country(name: string) {
  const bare = name.replace(/^\[[A-Za-z0-9]{1,8}\]\s*/, "");
  const codes = bare.toUpperCase().split(/[^A-Z]+/);
  return (
    countries.find(([, pattern]) => pattern.test(bare))?.[0] ??
    countries.find(([code]) => codes.includes(code))?.[0] ??
    countries.find(([, , flag]) => bare.includes(flag))?.[0] ??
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
export function parseSource(
  input: string,
  format: "auto" | "clash" | "sing-box" | "base64" | "socks5" = "auto",
) {
  let text = input.trim();
  if (format === "socks5") {
    if (!/^socks5:\/\//i.test(text)) throw Error("FORMAT_MISMATCH");
    return normalize([uri(text)]);
  }
  const encoded = /^[a-z0-9+/=_\s-]+$/i.test(text);
  if (format === "base64" && !encoded) throw Error("FORMAT_MISMATCH");
  if ((format === "auto" || format === "base64") && encoded)
    text = Buffer.from(text, "base64").toString();
  if (
    (format === "auto" || format === "base64") &&
    /^\w+:\/\//.test(text.trim())
  )
    return normalize(text.trim().split(/\s+/).map(uri));
  if (format === "base64") throw Error("FORMAT_MISMATCH");
  const data =
    format === "sing-box"
      ? JSON.parse(text)
      : parse(text, { maxAliasCount: 0 });
  if (format === "clash") return normalize(data?.proxies ?? data);
  if (format === "sing-box" && !Array.isArray(data?.outbounds))
    throw Error("FORMAT_MISMATCH");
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
