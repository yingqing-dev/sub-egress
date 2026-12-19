import type { Group, ProxyConfig, Rule } from "@egress/contracts";
import { outbound } from "./protocol";
import {
  DYNAMIC_GLOBAL_GROUP,
  MANUAL_GROUP,
  PREMIUM_GROUP,
  extractDynamicGroups,
  extractRegionSelectors,
  resolveRouteCandidates,
  uniqueStrings,
  type RuntimeNode,
} from "./groups";

const googleDomains = [
  "google.com",
  "googleapis.com",
  "gstatic.com",
  "googleusercontent.com",
  "gvt1.com",
  "gvt2.com",
  "withgoogle.com",
  "ggpht.com",
  "google",
  "g.co",
  "goo.gl",
];
export function buildSing(
  proxies: ProxyConfig[],
  nodes: RuntimeNode[],
  rules: Rule[],
  native: string,
  groups: Group[],
  port: number,
  regions: string,
) {
  const bindings = proxies.map((proxy) => ({
    proxy,
    outbound: outbound(proxy),
  }));
  const standard = nodes
    .filter((node) => !node.premium)
    .map((node) => node.name);
  const premium = nodes.filter((node) => node.premium).map((node) => node.name);
  const dynamic = extractDynamicGroups(nodes);
  const dynamicNames = dynamic.map((group) => group.name);
  const standardDynamic = dynamic
    .filter((group) => !group.premium)
    .map((group) => group.name);
  const premiumDynamic = dynamic
    .filter((group) => group.premium)
    .map((group) => group.name);
  const regionSelectors = extractRegionSelectors(dynamic, regions);
  const regionNames = regionSelectors.map((group) => group.name);
  const dynamicOutbounds = dynamic.map((group) => ({
    type: "urltest",
    tag: group.name,
    outbounds: group.proxies,
    url: group.url,
    interval: "5m",
  }));
  const regionOutbounds = regionSelectors.map((group) => ({
    type: "selector",
    tag: group.name,
    outbounds: group.proxies,
    default: group.proxies[0],
  }));
  const proxyCandidates = standard.length
    ? uniqueStrings([
        ...(standardDynamic.includes(DYNAMIC_GLOBAL_GROUP)
          ? [DYNAMIC_GLOBAL_GROUP]
          : []),
        ...regionNames,
        ...standardDynamic,
        ...standard,
        ...premiumDynamic,
        ...premium,
      ])
    : premium.length
      ? uniqueStrings([...premiumDynamic, ...premium])
      : ["direct"];
  const premiumCandidates = premium.length
    ? uniqueStrings([...premiumDynamic, ...premium, "PROXY"])
    : ["PROXY"];

  const active = groups.filter((group) => group.enabled);
  const available = new Set([
    "direct",
    "PROXY",
    "PREMIUM",
    ...regionNames,
    ...dynamicNames,
  ]);
  const covered = new Set(
    regionSelectors.map((group) => group.proxies[0]).filter(Boolean),
  );
  const routeGroups = active.map((group) => {
    const target = group.default_target;
    const candidates =
      target === MANUAL_GROUP || target === "__TAILSCALE_PROXY__"
        ? ["direct"]
        : resolveRouteCandidates(
            target,
            available,
            ["PREMIUM", "PROXY", "direct"],
            "PROXY",
            "PREMIUM",
            "direct",
            [
              ...regionNames,
              ...standardDynamic.filter((name) => !covered.has(name)),
            ],
          );
    return {
      type: "selector",
      tag: group.name,
      outbounds: uniqueStrings(candidates),
      default: uniqueStrings(candidates)[0],
    };
  });

  const routeTarget = (raw: string) => {
    const upper = raw.toUpperCase();
    if (upper === "DIRECT" || upper === "__TAILSCALE_PROXY__") return "direct";
    if (
      ["PROXY", "__MAIN_PROXY__"].includes(upper) ||
      raw === `[${port}] 主出站`
    )
      return "PROXY";
    if (
      ["PREMIUM", "__PREMIUM_PROXY__", "__AI_PROXY__"].includes(upper) ||
      raw === PREMIUM_GROUP
    )
      return "PREMIUM";
    if (upper === "REJECT") return "REJECT";
    return raw;
  };
  const validTargets = new Set([
    "direct",
    "PROXY",
    "PREMIUM",
    "REJECT",
    ...active.map((group) => group.name),
  ]);
  const routeRules: Record<string, unknown>[] = [
    { protocol: "dns", action: "hijack-dns" },
    { ip_is_private: true, outbound: "direct" },
  ];
  const pushRule = (key: string, value: string | number, target: string) => {
    const resolved = routeTarget(target);
    if (resolved !== "REJECT" && !validTargets.has(resolved)) return;
    routeRules.push({
      [key]: [value],
      ...(resolved === "REJECT"
        ? { action: "reject" }
        : { outbound: resolved }),
    });
  };
  for (const target of ["DIRECT", "Proxy", "Premium", "REJECT"]) {
    const domains = rules
      .filter((rule) => rule.target === target)
      .map((rule) => rule.domain);
    if (domains.length)
      routeRules.push({
        domain_suffix: domains,
        ...(target === "REJECT"
          ? { action: "reject" }
          : { outbound: routeTarget(target) }),
      });
  }
  for (const raw of native.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const [kind, value, target, ...rest] = line
      .split(",")
      .map((part) => part.trim());
    if (!kind || !value || !target) continue;
    const upper = kind.toUpperCase();
    if (upper === "DOMAIN") pushRule("domain", value, target);
    else if (upper === "DOMAIN-SUFFIX")
      pushRule("domain_suffix", value, target);
    else if (upper === "DOMAIN-KEYWORD")
      pushRule("domain_keyword", value, target);
    else if (upper === "IP-CIDR" || upper === "IP-CIDR6")
      pushRule("ip_cidr", value, target);
    else if (
      upper === "DST-PORT" &&
      /^\d+$/.test(value) &&
      rest[0] !== "no-resolve"
    )
      pushRule("port", Number(value), target);
  }
  for (const group of active) {
    if (group.domains.length)
      routeRules.push({ domain_suffix: group.domains, outbound: group.name });
    if (group.exact_domains.length)
      routeRules.push({ domain: group.exact_domains, outbound: group.name });
    if (group.keywords.length)
      routeRules.push({ domain_keyword: group.keywords, outbound: group.name });
    if (group.ip_cidrs.length)
      routeRules.push({ ip_cidr: group.ip_cidrs, outbound: group.name });
  }
  routeRules.push({ domain_suffix: googleDomains, outbound: "PROXY" });
  const ruleSets = [
    {
      type: "remote",
      tag: "geoip-cn",
      format: "binary",
      url: "https://cdn.jsdelivr.net/gh/SagerNet/sing-geoip@rule-set/geoip-cn.srs",
      download_detour: "PROXY",
    },
    {
      type: "remote",
      tag: "geosite-cn",
      format: "binary",
      url: "https://cdn.jsdelivr.net/gh/SagerNet/sing-geosite@rule-set/geosite-cn.srs",
      download_detour: "PROXY",
    },
  ];
  routeRules.push(
    { rule_set: ["geoip-cn"], outbound: "direct" },
    { rule_set: ["geosite-cn"], outbound: "direct" },
  );
  return {
    log: { level: "info", timestamp: true },
    dns: {
      servers: [{ type: "udp", tag: "dns-direct", server: "223.5.5.5" }],
      final: "dns-direct",
    },
    inbounds: [
      {
        type: "mixed",
        tag: "mixed-in",
        listen: "127.0.0.1",
        listen_port: 7890,
      },
    ],
    outbounds: [
      {
        type: "selector",
        tag: "PROXY",
        outbounds: uniqueStrings(proxyCandidates),
        default: uniqueStrings(proxyCandidates)[0],
      },
      {
        type: "selector",
        tag: "PREMIUM",
        outbounds: uniqueStrings(premiumCandidates),
        default: uniqueStrings(premiumCandidates)[0],
      },
      ...routeGroups,
      ...regionOutbounds,
      ...dynamicOutbounds,
      { type: "direct", tag: "direct" },
      ...bindings.map((binding) => binding.outbound),
    ],
    route: {
      rules: routeRules,
      rule_set: ruleSets,
      auto_detect_interface: true,
      default_domain_resolver: "dns-direct",
      final: "PROXY",
    },
    experimental: { cache_file: { enabled: true } },
  };
}
