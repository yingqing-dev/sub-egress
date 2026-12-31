import { isIPv4 } from "node:net";
import { stringify } from "yaml";
import {
  brandProxyName,
  normalizeSourceCode,
  stripFlagEmoji,
  type Group,
  type ProxyConfig,
  type Rule,
} from "@egress/contracts";
import type { subscriptionOptions } from "@egress/core";
import { RULES, TUN_CONFIG, DNS_CONFIG, SNIFFER_CONFIG } from "./defaults";
import { compile } from "./policy";
import { params } from "./protocol";
import {
  DYNAMIC_GLOBAL_GROUP,
  DYNAMIC_PREMIUM_GROUP,
  MANUAL_GROUP,
  PREMIUM_GROUP,
  HOP_PREFIX,
  RELAY_GROUP,
  RELAY_PREFIX,
  extractDynamicGroups,
  extractRegionSelectors,
  extractRelayGroup,
  extractSourceGroups,
  extractSourceSelectors,
  sourceGroupsEnabled,
  relayManualEnabled,
  isRelayTargetCandidate,
  resolveRouteCandidates,
  uniqueStrings,
  portRegionChoices,
  ensureTargetSelectors,
  extractRelayTargetGroups,
  attachRelayTargetGroups,
  relayRegionList,
  relayRegionsOverlap,
  DEFAULT_RELAY_HOPS,
  DEFAULT_RELAY_TARGETS,
  type ProxyGroup,
  type RuntimeNode,
} from "./groups";
import { buildSing } from "./sing";
export { compile, RULES };
export {
  HOP_PREFIX,
  sourceGroupsEnabled,
  relayManualEnabled,
  DEFAULT_RELAY_HOPS,
  DEFAULT_RELAY_TARGETS,
  relayRegionList,
  relayRegionsOverlap,
};
export function displayProxyName(
  proxy: { name?: unknown; hop?: unknown; original_name?: unknown },
  sourceCode?: string,
  nodeNameFlags = false,
) {
  const raw = String(proxy.original_name ?? proxy.name ?? "");
  const bare = raw.startsWith(HOP_PREFIX) ? raw.slice(HOP_PREFIX.length) : raw;
  const branded = sourceCode
    ? brandProxyName(normalizeSourceCode(sourceCode, sourceCode), bare)
    : String(proxy.name ?? raw);
  // 默认去掉节点名里的国旗，避免和策略组国旗图标重复。Strip node flags by default so they do not duplicate group flag icons.
  const visible = nodeNameFlags ? branded : stripFlagEmoji(branded);
  return proxy.hop === "relay" && !visible.startsWith(HOP_PREFIX)
    ? HOP_PREFIX + visible
    : visible;
}
export function systemGroupIcon(origin: string | undefined, name: string) {
  if (!origin?.startsWith("https://")) return undefined;
  return origin.replace(/\/+$/, "") + "/icons/" + name + ".png";
}

type Options = NonNullable<ReturnType<typeof subscriptionOptions>>;
type Entry = {
  config: ProxyConfig;
  premium: boolean;
  source?: string;
  sourceId?: number;
  sourceCode?: string;
};
function isTailnetServer(server: unknown) {
  if (typeof server !== "string" || !isIPv4(server)) return false;
  const [first, second] = server.split(".");
  return first === "100" && Number(second) >= 64 && Number(second) <= 127;
}

function uri(proxy: ProxyConfig) {
  const host = String(proxy.server).includes(":")
    ? "[" + proxy.server + "]"
    : proxy.server;
  const end = "@" + host + ":" + proxy.port;
  const tag = "#" + encodeURIComponent(proxy.name);
  if (proxy.type === "socks5") {
    const auth =
      proxy.username || proxy.password
        ? `${encodeURIComponent(String(proxy.username ?? ""))}:${encodeURIComponent(String(proxy.password ?? ""))}@`
        : "";
    return `socks5://${auth}${host}:${proxy.port}${tag}`;
  }
  if (proxy.type === "ss")
    return (
      "ss://" +
      Buffer.from(proxy.cipher + ":" + proxy.password + end).toString(
        "base64",
      ) +
      tag
    );
  if (["trojan", "vless", "hysteria2", "anytls"].includes(proxy.type)) {
    const query = params(proxy);
    return (
      (proxy.type === "hysteria2" ? "hy2" : proxy.type) +
      "://" +
      encodeURIComponent(
        String(proxy.type === "vless" ? proxy.uuid : proxy.password),
      ) +
      end +
      (proxy.type === "anytls" ? "/?" : "?") +
      query +
      tag
    );
  }
  if (proxy.type === "vmess")
    return (
      "vmess://" +
      Buffer.from(
        JSON.stringify({
          v: "2",
          ps: proxy.name,
          add: proxy.server,
          port: proxy.port,
          id: proxy.uuid,
          aid: proxy.alterId ?? 0,
          net: proxy.network ?? "tcp",
          tls: proxy.tls ? "tls" : "",
        }),
      ).toString("base64")
    );
}
function zeroBandwidth(value: unknown) {
  if (value == null || value === "") return true;
  if (typeof value === "number") return value <= 0;
  if (typeof value === "boolean") return false;
  const first = String(value).trim().split(/\s+/)[0];
  return first ? Number(first) <= 0 : true;
}
function sanitized(proxy: ProxyConfig, stash: boolean) {
  for (const key of Object.keys(proxy))
    if (proxy[key] == null) delete proxy[key];
  if (proxy.type === "vless") {
    if (
      proxy.network === "xhttp" &&
      !Object.keys((proxy["xhttp-opts"] as object) ?? {}).length
    )
      proxy["xhttp-opts"] = { mode: "auto" };
    if (stash) {
      delete proxy.cipher;
      delete proxy.alterId;
    }
  }
  if (proxy.type === "anytls") delete proxy["padding-scheme"];
  if (proxy.type === "hysteria2")
    for (const key of ["up", "down"])
      if (zeroBandwidth(proxy[key])) delete proxy[key];
}
function groupOutput(group: ProxyGroup) {
  return {
    name: group.name,
    type: group.type,
    ...(group.icon ? { icon: group.icon } : {}),
    proxies: group.proxies,
    ...(group.url ? { url: group.url, interval: group.interval } : {}),
    ...(group.type === "url-test" && group.tolerance != null
      ? { tolerance: group.tolerance }
      : {}),
  };
}
export function build(
  entries: Entry[],
  options: Options,
  rules: Rule[],
  port: number,
  groups: Group[] = [],
  native = "",
  terminal = 7898,
  regions = "JP",
  inspect?: (
    groups: { name: string; type: string; proxies: string[] }[],
  ) => void,
  sourceGroups = true,
  relay: {
    hops?: string;
    targets?: string;
    dynamicGlobal?: boolean;
    premium?: boolean;
    groupNameFlags?: boolean;
    nodeNameFlags?: boolean;
    relayManual?: boolean;
    origin?: string;
  } = {},
) {
  const stash = options.client === "stash";
  const hopRegions = relayRegionList(relay.hops, DEFAULT_RELAY_HOPS);
  const targetRegions = relayRegionList(
    relay.targets,
    DEFAULT_RELAY_TARGETS,
  ).filter((code) => !relayRegionsOverlap(hopRegions, [code]).length);
  const dynamicGlobal = relay.dynamicGlobal === true;
  const relayPremium = relay.premium !== false;
  const groupNameFlags = relay.groupNameFlags === true;
  const nodeNameFlags = relay.nodeNameFlags === true;
  const icon = (name: string) => systemGroupIcon(relay.origin, name);
  const mainName = "[" + port + "] 主出站",
    terminalName = "[" + terminal + "] 副出站";
  if (!entries.length && options.format === "clash") {
    const selectors = [
      { name: mainName, type: "select", proxies: ["DIRECT"] },
      { name: PREMIUM_GROUP, type: "select", proxies: [mainName, "DIRECT"] },
    ];
    if (!stash)
      selectors.push(
        { name: terminalName, type: "select", proxies: ["DIRECT"] },
        {
          name: "GLOBAL",
          type: "select",
          proxies: [mainName, PREMIUM_GROUP, terminalName, "DIRECT"],
        },
      );
    inspect?.(selectors);
    return {
      type: "text/yaml",
      body: stringify({
        "mixed-port": port,
        "allow-lan": true,
        mode: "rule",
        "log-level": "info",
        proxies: [],
        "proxy-groups": selectors,
        rules: [`MATCH,${mainName}`],
      }),
    };
  }
  const used = new Set([
    mainName,
    terminalName,
    MANUAL_GROUP,
    PREMIUM_GROUP,
    "GLOBAL",
    "PROXY",
    "PREMIUM",
    "direct",
    "DIRECT",
    "REJECT",
    DYNAMIC_GLOBAL_GROUP,
    DYNAMIC_PREMIUM_GROUP,
    RELAY_GROUP,
    ...groups.map((group) => group.name),
  ]);
  let proxies: ProxyConfig[] = [],
    runtime: RuntimeNode[] = [];
  const alias = new Map<string, string>(),
    dialers = new Map<ProxyConfig, string>();

  for (const entry of entries) {
    const proxy = { ...entry.config };
    const brandedCode =
      entry.sourceCode || entry.source
        ? normalizeSourceCode(
            entry.sourceCode,
            String(entry.source ?? entry.sourceCode ?? "SRC"),
          )
        : undefined;
    proxy.name = displayProxyName(proxy, brandedCode, nodeNameFlags);
    const scoped = String(entry.sourceId ?? entry.source ?? "") + ":";
    const original = String(proxy.original_name ?? entry.config.name);
    const country = String(proxy.country_code ?? "").toUpperCase();
    const manual = Boolean(entry.config.manual_only);
    const dialerOnly =
      Boolean(entry.config.dialer_only) || proxy.type === "tailscale";
    const excluded = manual || dialerOnly || proxy.type === "tailscale";
    if (
      options.format !== "clash" &&
      (excluded || ["xhttp", "splithttp"].includes(String(proxy.network)))
    )
      continue;
    if (
      options.format === "sing-box" &&
      ![
        "ss",
        "vmess",
        "vless",
        "trojan",
        "anytls",
        "hysteria2",
        "tuic",
        "socks5",
        "http",
      ].includes(proxy.type)
    )
      continue;
    if (proxy.type === "tailscale") {
      if (!options.include || options.format !== "clash") continue;
      if (options.hostname) proxy.hostname = options.hostname;
      if (stash) {
        delete proxy["state-dir"];
        if (
          !proxy.hostname ||
          (proxy.hostname === "flclash-client" && !options.hostname)
        )
          proxy.hostname = "stash-ios";
      }
    }
    sanitized(proxy, stash);
    if (options.tsInterface && isTailnetServer(proxy.server))
      proxy["interface-name"] = options.tsInterface;
    let suffix = 1;
    while (used.has(proxy.name))
      proxy.name = entry.config.name + " " + ++suffix;
    used.add(proxy.name);
    alias.set(scoped + original, proxy.name);
    if (!alias.has(original)) alias.set(original, proxy.name);
    if (typeof proxy["dialer-proxy"] === "string") dialers.set(proxy, scoped);
    for (const key of [
      "manual_only",
      "dialer_only",
      "original_name",
      "legacy_order",
      "country_code",
      "source_name",
      "source_tier",
      "is_residential",
      "display_name",
      "country_flag",
      "hop",
      "entry_country",
      "hop_checked",
    ])
      delete proxy[key];
    proxies.push(proxy);
    runtime.push({
      name: proxy.name,
      country,
      premium: entry.premium,
      manual,
      dialer: dialerOnly,
      sourceCode: brandedCode,
    });
  }
  for (const [proxy, scope] of dialers) {
    const target = String(proxy["dialer-proxy"]);
    const mapped = alias.get(scope + target) ?? alias.get(target);
    if (mapped && mapped !== proxy.name) proxy["dialer-proxy"] = mapped;
    else delete proxy["dialer-proxy"];
  }
  const order = proxies
    .map((_, index) => index)
    .sort(
      (left, right) =>
        (runtime[left]!.country < runtime[right]!.country
          ? -1
          : runtime[left]!.country > runtime[right]!.country
            ? 1
            : 0) || left - right,
    );
  proxies = order.map((index) => proxies[index]!);
  runtime = order.map((index) => runtime[index]!);
  if (options.format === "base64")
    return {
      type: "text/plain",
      body: Buffer.from(
        proxies
          .map(uri)
          .filter((value): value is string => Boolean(value))
          .join("\n"),
      ).toString("base64"),
    };
  if (options.format === "sing-box") {
    const config = buildSing(
      proxies,
      runtime,
      rules,
      native,
      groups,
      port,
      regions,
      dynamicGlobal,
      groupNameFlags,
    );
    inspect?.(
      config.outbounds.flatMap((o) =>
        "outbounds" in o && Array.isArray(o.outbounds)
          ? [
              {
                name: String(o.tag),
                type: String(o.type),
                proxies: o.outbounds,
              },
            ]
          : [],
      ),
    );
    return { type: "application/json", body: JSON.stringify(config) };
  }

  const standard = runtime
    .filter((node) => !node.premium && !node.manual && !node.dialer)
    .map((node) => node.name);
  const premium = runtime
    .filter((node) => node.premium && !node.manual && !node.dialer)
    .map((node) => node.name);
  const manual = runtime
    .filter((node) => node.manual && !node.dialer)
    .map((node) => node.name);
  const dynamic = extractDynamicGroups(runtime, dynamicGlobal, groupNameFlags);
  const sources = sourceGroups ? extractSourceGroups(runtime) : [];
  const sourceSelectors = extractSourceSelectors(sources);
  const relayGroup = extractRelayGroup(proxies, runtime, hopRegions);
  if (relayGroup && icon("relay")) relayGroup.icon = icon("relay");
  const relayNames: string[] = [];
  const relayNamesByCountry = new Map<string, string[]>();
  if (relayGroup) {
    const targets = proxies
      .map((proxy, index) => ({ proxy, node: runtime[index]! }))
      .filter(({ proxy, node }) =>
        isRelayTargetCandidate(proxy, node, targetRegions),
      )
      .sort((a, b) => {
        const rank = (name: string) =>
          /家宽|原生/.test(name) ? 0 : /AnyTLS|\bA\b/.test(name) ? 1 : 2;
        return rank(a.node.name) - rank(b.node.name);
      });
    for (const { proxy, node } of targets) {
      let clonedName = `${RELAY_PREFIX}${node.name}`;
      let suffix = 1;
      while (used.has(clonedName))
        clonedName = `${RELAY_PREFIX}${node.name} ${++suffix}`;
      used.add(clonedName);
      proxies.push({
        ...proxy,
        name: clonedName,
        "dialer-proxy": RELAY_GROUP,
      });
      relayNames.push(clonedName);
      const list = relayNamesByCountry.get(node.country) ?? [];
      list.push(clonedName);
      relayNamesByCountry.set(node.country, list);
    }
  }
  const regional = ensureTargetSelectors(
    extractRegionSelectors(dynamic, regions, groupNameFlags),
    dynamic,
    targetRegions,
    groupNameFlags,
  );
  const relayTargetGroups = extractRelayTargetGroups(
    relayNamesByCountry,
    groupNameFlags,
    relay.relayManual !== false,
  );
  attachRelayTargetGroups(regional, dynamic, relayTargetGroups);
  const relayTargetNames = relayTargetGroups.map((group) => group.name);
  const premiumDynamic = dynamic
    .filter((group) => group.premium)
    .map((group) => group.name);
  const portChoices = portRegionChoices(regional, dynamic, dynamicGlobal);
  const mainCandidates = standard.length
    ? portChoices
    : uniqueStrings([
        ...(premiumDynamic.includes(DYNAMIC_PREMIUM_GROUP)
          ? [DYNAMIC_PREMIUM_GROUP]
          : []),
        ...premiumDynamic,
        ...premium,
      ]);
  const main: ProxyGroup = {
    name: mainName,
    type: "select",
    proxies: mainCandidates.length ? mainCandidates : ["DIRECT"],
    ...(icon("main") ? { icon: icon("main") } : {}),
  };
  const premiumRelay = relayPremium ? relayTargetNames : [];
  const premiumCandidates = premium.length
    ? uniqueStrings([
        ...premiumDynamic,
        ...premium,
        ...premiumRelay,
        mainName,
      ])
    : uniqueStrings([mainName, ...premiumRelay, ...portChoices]);
  // 无高级节点时默认主出站，跳板组只作候选。Without premium nodes, keep main as the default and list hop groups after it.
  const premiumGroup: ProxyGroup = {
    name: PREMIUM_GROUP,
    type: "select",
    proxies: premiumCandidates.length ? premiumCandidates : ["DIRECT"],
    ...(icon("premium") ? { icon: icon("premium") } : {}),
  };
  const terminalCandidates = standard.length
    ? portChoices
    : uniqueStrings([...premiumDynamic, ...premium]);
  const terminalGroup: ProxyGroup = {
    name: terminalName,
    type: "select",
    proxies: terminalCandidates.length ? terminalCandidates : ["DIRECT"],
    ...(icon("terminal") ? { icon: icon("terminal") } : {}),
  };
  const globalGroup: ProxyGroup = {
    name: "GLOBAL",
    type: "select",
    ...(icon("global") ? { icon: icon("global") } : {}),
    proxies: uniqueStrings([
      mainName,
      PREMIUM_GROUP,
      terminalName,
      ...portChoices,
      "DIRECT",
    ]),
  };
  const manualGroup: ProxyGroup = {
    name: MANUAL_GROUP,
    type: "select",
    proxies: uniqueStrings([...manual, "DIRECT"]),
  };

  const tail = proxies.find((proxy) => proxy.type === "tailscale")?.name;
  const active = groups.filter((group) => group.enabled);
  const available = new Set([
    "DIRECT",
    mainName,
    PREMIUM_GROUP,
    ...(stash ? [] : [terminalName]),
    ...portChoices,
    ...premiumDynamic,
    ...(manual.length ? [MANUAL_GROUP] : []),
  ]);
  const extra = portChoices;
  const routeSelectors: ProxyGroup[] = active.map((group) => {
    const target = group.default_target;
    const candidates =
      target === MANUAL_GROUP
        ? uniqueStrings([...manual, "DIRECT"])
        : target === "__TAILSCALE_PROXY__"
          ? uniqueStrings([...(tail ? [tail] : []), "DIRECT"])
          : resolveRouteCandidates(
              target,
              available,
              [PREMIUM_GROUP, mainName, "DIRECT"],
              mainName,
              PREMIUM_GROUP,
              "DIRECT",
              extra,
            );
    return {
      name: group.name,
      type: "select",
      ...(group.icon ? { icon: group.icon } : {}),
      proxies: candidates.length ? candidates : ["DIRECT"],
    };
  });
  const policy = compile(
    groups,
    native,
    rules,
    runtime.map((node) => node.name),
    tail,
    RULES,
    { main: mainName, premium: PREMIUM_GROUP },
  );
  const hasManualRoute = active.some(
    (group) => group.default_target === MANUAL_GROUP,
  );
  const manualReferenced = policy.lines.some((line) =>
    line.split(",").some((part) => part.trim() === MANUAL_GROUP),
  );
  const includeManual =
    manual.length > 0 && (!hasManualRoute || manualReferenced);
  const proxyGroups = [
    main,
    premiumGroup,
    ...(stash ? [] : [terminalGroup, globalGroup]),
    ...(includeManual ? [manualGroup] : []),
    ...routeSelectors,
    ...regional,
    ...sourceSelectors,
    ...sources,
    ...dynamic,
    ...relayTargetGroups,
    ...(relayGroup && relayNames.length ? [relayGroup] : []),
  ].map(groupOutput);
  inspect?.(proxyGroups);
  const fakeIpFilter = [
    ...DNS_CONFIG["fake-ip-filter"],
    ...rules
      .filter((rule) => rule.target === "DIRECT")
      .flatMap((rule) => ["*." + rule.domain, rule.domain]),
  ];
  const common = {
    "mixed-port": port,
    "allow-lan": true,
    mode: "rule",
    "log-level": "info",
    ipv6: false,
    profile: { "store-selected": true },
    dns: {
      ...DNS_CONFIG,
      "fake-ip-filter": fakeIpFilter,
    },
    proxies,
    "proxy-groups": proxyGroups,
    rules: policy.lines,
  };
  return {
    type: "text/yaml",
    body: stringify(
      stash
        ? common
        : {
            "mixed-port": port,
            "allow-lan": true,
            mode: "rule",
            "log-level": "info",
            ipv6: false,
            "unified-delay": true,
            "tcp-concurrent": true,
            "find-process-mode": "strict",
            profile: { "store-selected": true },
            sniffer: SNIFFER_CONFIG,
            tun: TUN_CONFIG,
            listeners:
              terminal === port
                ? []
                : [
                    {
                      name: "terminal-port-" + terminal,
                      type: "mixed",
                      listen: "127.0.0.1",
                      port: terminal,
                      udp: false,
                      proxy: terminalName,
                    },
                  ],
            dns: common.dns,
            proxies,
            "proxy-groups": proxyGroups,
            rules: policy.lines,
          },
    ),
  };
}
