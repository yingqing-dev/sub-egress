import ipaddr from "ipaddr.js";
import type { Group, Rule } from "@egress/contracts";

type RouteOptions = {
  port: number;
  groups: Group[];
  userRules: Rule[];
  adminRules: Rule[];
  userNative: string;
  adminNative: string;
  hasPremium: boolean;
  defaults: string[];
};
export type RouteResult = {
  query: string;
  normalized: string;
  targetGroup: string;
  category: "direct" | "main" | "premium" | "reject" | "custom";
  matchedRule: string;
  source: string;
  effectiveNote: string;
};
function normalize(raw: string) {
  const input = raw.trim();
  let host = "";
  let port: number | undefined;
  try {
    const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(input);
    const url = new URL(scheme ? input : "http://" + input);
    host = url.hostname
      .replace(/^\[|\]$/g, "")
      .toLowerCase()
      .replace(/\.$/, "");
    if (url.port) port = Number(url.port);
    else if (scheme)
      port =
        url.protocol === "https:"
          ? 443
          : url.protocol === "http:"
            ? 80
            : undefined;
  } catch {
    return null;
  }
  if (!host) return null;
  return { host, port };
}
function groupLines(group: Group) {
  return [
    ...group.domains.map((value) => `DOMAIN-SUFFIX,${value},${group.name}`),
    ...group.exact_domains.map((value) => `DOMAIN,${value},${group.name}`),
    ...group.keywords.map((value) => `DOMAIN-KEYWORD,${value},${group.name}`),
    ...group.ip_cidrs.map(
      (value) =>
        `${value.includes(":") ? "IP-CIDR6" : "IP-CIDR"},${value},${group.name},no-resolve`,
    ),
  ];
}
export function evaluateRoute(
  query: string,
  options: RouteOptions,
): RouteResult | null {
  const normalized = normalize(query);
  if (!normalized) return null;
  const main = `[${options.port}] 主出站`;
  const premium = "精选高级";
  const expand = (line: string) =>
    line
      .replaceAll("__MAIN_PROXY__", main)
      .replace(/__(PREMIUM|AI)_PROXY__/g, premium)
      .replaceAll("__TAILSCALE_PROXY__", "DIRECT");
  const active = options.groups.filter((group) => group.enabled);
  const custom = (native: string) =>
    native
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"));
  const adminNative = custom(options.adminNative);
  const userNative = custom(options.userNative);
  const lines = (target: Rule["target"], rules: Rule[]) =>
    rules
      .filter((rule) => rule.target === target)
      .map(
        (rule) =>
          `DOMAIN-SUFFIX,${rule.domain},${target === "Proxy" ? main : target === "Premium" ? premium : target}`,
      );
  const stages: Array<{
    source: string;
    lines: string[];
    tailscale?: boolean;
  }> = [];
  for (const group of active.filter(
    (item) => item.default_target === "__TAILSCALE_PROXY__",
  ))
    stages.push({
      source: "策略组 · " + group.name,
      lines: groupLines(group),
      tailscale: true,
    });
  const allNative = [
    ...adminNative.map((line) => ({ source: "平台原生规则", line })),
    ...userNative.map((line) => ({ source: "个人原生规则", line })),
  ];
  const tailLines = allNative.filter((item) =>
    item.line.includes("__TAILSCALE_PROXY__"),
  );
  for (const item of tailLines)
    stages.push({
      source: item.source,
      lines: [expand(item.line)],
      tailscale: true,
    });
  for (const target of ["DIRECT", "Proxy", "Premium"] as const) {
    const label =
      target === "DIRECT" ? "直连" : target === "Proxy" ? "主出站" : "精选高级";
    stages.push({
      source: "平台 · " + label + "域名",
      lines: lines(target, options.adminRules),
    });
    stages.push({
      source: "个人 · " + label + "域名",
      lines: lines(target, options.userRules),
    });
  }
  for (const item of allNative.filter(
    (line) => !line.line.includes("__TAILSCALE_PROXY__"),
  ))
    stages.push({ source: item.source, lines: [expand(item.line)] });
  for (const group of active.filter(
    (item) => item.default_target !== "__TAILSCALE_PROXY__",
  ))
    stages.push({ source: "策略组 · " + group.name, lines: groupLines(group) });
  stages.push({
    source: "系统内置默认规则",
    lines: options.defaults.map(expand),
  });

  const parsedIp = (() => {
    try {
      return ipaddr.parse(normalized.host);
    } catch {
      return undefined;
    }
  })();
  const find = (line: string, tailscale = false) => {
    const parts = line.split(",").map((part) => part.trim());
    const [kind, value, target] = parts;
    if (kind === "MATCH" && value) return { line, target: value };
    if (!kind || !value || !target) return undefined;
    if (!tailscale && ["AND", "GEOSITE", "GEOIP"].includes(kind.toUpperCase()))
      return undefined;
    let matched = false;
    if (kind === "DOMAIN") matched = normalized.host === value.toLowerCase();
    if (
      kind === "DOMAIN-SUFFIX" &&
      (normalized.host === value.toLowerCase() ||
        normalized.host.endsWith("." + value.toLowerCase()))
    )
      matched = true;
    if (
      kind === "DOMAIN-KEYWORD" &&
      normalized.host.includes(value.toLowerCase())
    )
      matched = true;
    if (kind === "DST-PORT" && normalized.port != null)
      matched = normalized.port === Number(value);
    if ((kind === "IP-CIDR" || kind === "IP-CIDR6") && parsedIp) {
      try {
        const [network, prefix] = ipaddr.parseCIDR(value);
        matched =
          parsedIp.kind() === network.kind() && parsedIp.match(network, prefix);
      } catch {
        matched = false;
      }
    }
    return matched ? { line, target } : undefined;
  };
  for (const stage of stages) {
    for (const line of stage.lines) {
      const match = find(line, stage.tailscale);
      if (!match) continue;
      const group = active.find((item) => item.name === match.target);
      const category: RouteResult["category"] =
        match.target === "DIRECT" || stage.tailscale
          ? "direct"
          : match.target === "REJECT"
            ? "reject"
            : match.target === main || group?.default_target === "main"
              ? "main"
              : match.target === premium || group?.default_target === "premium"
                ? "premium"
                : "custom";
      let effectiveNote = "";
      if (stage.tailscale)
        effectiveNote =
          "设备启用内嵌 Tailscale 时由 Tailscale 节点转发；否则直连。";
      else if (category === "premium" && !options.hasPremium)
        effectiveNote = "当前账号没有高级节点时会回落到主出站。";
      return {
        query,
        normalized:
          normalized.port != null
            ? `${normalized.host}:${normalized.port}`
            : normalized.host,
        targetGroup: match.target,
        category,
        matchedRule: expand(line),
        source: stage.source,
        effectiveNote,
      };
    }
  }
  return null;
}
