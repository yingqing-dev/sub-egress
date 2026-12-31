import {
  regions,
  regionCodes,
  selectorName,
  dynamicGroupName,
  flagIconUrl,
  regionMeta,
  relayTargetGroupName,
  matchGroupName,
} from "@egress/contracts";
export const PREMIUM_GROUP = "精选高级";
export const MANUAL_GROUP = "[手动] 专用节点";
export const DYNAMIC_PREMIUM_GROUP = "[动态·精选高级] ⭐ 精选高级主备";
export const DYNAMIC_GLOBAL_GROUP = "[动态·全局] 🌐 日常全网优选";
export const RELAY_GROUP = "[中转] 🚀 亚洲近邻TCP跳板";
export const RELAY_PREFIX = "⚡→ ";
export const HOP_PREFIX = "↪ ";
const CHECK_URL = "http://www.gstatic.com/generate_204";

export type RuntimeNode = {
  name: string;
  country: string;
  premium: boolean;
  manual: boolean;
  dialer: boolean;
  sourceCode?: string;
};

export type ProxyGroup = {
  name: string;
  type: "select" | "url-test" | "fallback";
  proxies: string[];
  icon?: string;
  url?: string;
  interval?: number;
  tolerance?: number;
  country?: string;
};

export type DynamicGroup = ProxyGroup & {
  country?: string;
  code?: string;
  premium: boolean;
};

export function uniqueStrings(items: string[]) {
  return [...new Set(items.filter(Boolean))];
}
function residentialOrder(names: string[]) {
  const score = (name: string) => [
    name.includes(" A ") || name.includes("AnyTLS") ? 0 : 1,
    name.includes("01") || name.includes("主线") ? 0 : 1,
    name,
  ];
  return [...names].sort((a, b) => {
    const left = score(a),
      right = score(b);
    return (
      Number(left[0]) - Number(right[0]) ||
      Number(left[1]) - Number(right[1]) ||
      String(left[2]).localeCompare(String(right[2]), "en")
    );
  });
}
export const DEFAULT_RELAY_HOPS = "HK,TW,SG,KR";
export const DEFAULT_RELAY_TARGETS = "JP";
export const RELAY_TCP_TYPES = new Set([
  "anytls",
  "vless",
  "vmess",
  "trojan",
  "ss",
]);

export function relayRegionList(
  configured: string | undefined,
  fallback: string,
) {
  return regionCodes(configured?.trim() ? configured : fallback);
}

export function relayRegionsOverlap(hops: string[], targets: string[]) {
  const hopSet = new Set(hops);
  return targets.filter((code) => hopSet.has(code));
}

function dynamicRegionMeta(code: string) {
  return regionMeta(code);
}

export function extractDynamicGroups(
  nodes: RuntimeNode[],
  dynamicGlobal = false,
  groupNameFlags = false,
): DynamicGroup[] {
  const standard = nodes.filter(
    (node) => !node.premium && !node.manual && !node.dialer,
  );
  const premium = nodes.filter(
    (node) => node.premium && !node.manual && !node.dialer,
  );
  const groups: DynamicGroup[] = [];
  const codes = [
    ...regions.map((region) => region.code),
    ...standard
      .map((node) => node.country)
      .filter((code) => code && !regions.some((region) => region.code === code)),
  ];
  for (const code of [...new Set(codes)]) {
    const region = dynamicRegionMeta(code);
    const names = standard
      .filter((node) => node.country === region.code)
      .map((node) => node.name);
    if (!names.length) continue;
    groups.push({
      name: dynamicGroupName(region, groupNameFlags),
      type: "url-test",
      proxies: names,
      url: CHECK_URL,
      interval: 300,
      tolerance: 50,
      country: region.code,
      premium: false,
      ...(flagIconUrl(region.code) ? { icon: flagIconUrl(region.code) } : {}),
    });
  }
  if (premium.length) {
    groups.push({
      name: DYNAMIC_PREMIUM_GROUP,
      type: "fallback",
      proxies: residentialOrder(premium.map((node) => node.name)),
      url: CHECK_URL,
      interval: 300,
      tolerance: 50,
      premium: true,
    });
  }
  // 动态全局默认关闭，避免端口组再出现一份全节点测速。Global url-test stays off unless enabled.
  if (dynamicGlobal && standard.length) {
    groups.push({
      name: DYNAMIC_GLOBAL_GROUP,
      type: "url-test",
      proxies: standard.map((node) => node.name),
      url: CHECK_URL,
      interval: 300,
      tolerance: 100,
      premium: false,
    });
  }
  return groups;
}
function providerCode(node: RuntimeNode) {
  if (node.sourceCode) return node.sourceCode.toUpperCase();
  const bare = node.name.startsWith(HOP_PREFIX)
    ? node.name.slice(HOP_PREFIX.length)
    : node.name.startsWith(RELAY_PREFIX)
      ? node.name.slice(RELAY_PREFIX.length)
      : node.name;
  return bare.match(/^\[([A-Za-z0-9]+)\]/)?.[1]?.toUpperCase() ?? "SRC";
}
export function extractSourceGroups(nodes: RuntimeNode[]): DynamicGroup[] {
  const grouped = new Map<
    string,
    { code: string; premium: boolean; names: string[] }
  >();
  for (const node of nodes) {
    if (node.manual || node.dialer) continue;
    const code = providerCode(node);
    const key = (node.premium ? "premium:" : "standard:") + code;
    const entry = grouped.get(key) ?? {
      code,
      premium: node.premium,
      names: [] as string[],
    };
    entry.names.push(node.name);
    grouped.set(key, entry);
  }
  return [...grouped.values()].map(({ code, premium, names }) => ({
    name: premium
      ? `[源·${code}] ⭐ ${code} 精选高级专区`
      : `[源·${code}] 🌐 供应商 ${code} 专区`,
    type: premium ? "fallback" : "url-test",
    proxies: premium ? residentialOrder(names) : names,
    url: CHECK_URL,
    interval: 300,
    tolerance: 50,
    premium,
    code,
  }));
}
export function sourceSelectorName(code: string, premium = false) {
  return premium
    ? `[供应商·${code}] ⭐ ${code} 精选高级`
    : `[供应商·${code}] 🌐 ${code} 节点`;
}
export function extractSourceSelectors(
  sources: DynamicGroup[],
): ProxyGroup[] {
  return sources
    .filter((group) => !group.premium)
    .map((group) => ({
      name: sourceSelectorName(group.code ?? "OTHER"),
      type: "select",
      proxies: uniqueStrings([group.name, ...group.proxies]),
    }));
}
export function sourceGroupsEnabled(
  platform?: boolean,
  user?: boolean,
) {
  return user ?? platform ?? true;
}
export function relayManualEnabled(
  platform?: boolean,
  user?: boolean,
) {
  return user ?? platform ?? true;
}
export function extractRegionSelectors(
  dynamic: DynamicGroup[],
  configured: string,
  groupNameFlags = false,
): ProxyGroup[] {
  const values = regionCodes(configured);
  if (!values.length) return [];
  const all = values.includes("*") || values.includes("ALL");
  const selectors: ProxyGroup[] = [];
  for (const region of regions) {
    if (!all && !values.includes(region.code)) continue;
    const dynamicGroup = dynamic.find(
      (group) => !group.premium && group.country === region.code,
    );
    if (!dynamicGroup?.proxies.length) continue;
    selectors.push({
      name: selectorName(region, groupNameFlags),
      type: "select",
      proxies: uniqueStrings([dynamicGroup.name, ...dynamicGroup.proxies]),
      country: region.code,
      ...(flagIconUrl(region.code) ? { icon: flagIconUrl(region.code) } : {}),
    });
  }
  return selectors;
}
export function resolveRouteCandidates(
  target: string,
  available: Set<string>,
  defaults: string[],
  main: string,
  premium: string,
  direct: string,
  extra: string[],
) {
  const resolved = matchGroupName(target, available);
  const candidates =
    resolved === "direct"
      ? [direct, main, premium, ...extra]
      : resolved === "main"
        ? [main, premium, direct, ...extra]
        : resolved === "premium"
          ? [premium, main, direct, ...extra]
          : resolved && available.has(resolved)
            ? [resolved, ...defaults, ...extra]
            : [...defaults, ...extra];
  return uniqueStrings(candidates);
}

export function isCleanTcpNode(
  proxy: { name?: unknown; type?: unknown; network?: unknown; [key: string]: unknown },
  node: RuntimeNode,
) {
  if (node.manual || node.dialer) return false;
  if (proxy["dialer-proxy"]) return false;
  const name = String(proxy.name ?? "");
  if (name.startsWith(RELAY_PREFIX)) return false;
  if (/cdn|xhttp/i.test(name)) return false;
  const network = String(proxy.network ?? "").toLowerCase();
  if (network === "xhttp" || network === "splithttp") return false;
  const type = String(proxy.type ?? "").toLowerCase();
  return RELAY_TCP_TYPES.has(type);
}

// 大区筛选：节点名称地区是否落在配置的跳板/目标大区。Region membership uses stored country_code.
export function inRelayRegions(country: string, allowed: string[]) {
  return allowed.includes(country);
}

export function isRelayHopCandidate(
  proxy: { name?: unknown; type?: unknown; network?: unknown; [key: string]: unknown },
  node: RuntimeNode,
  hopRegions: string[],
) {
  return (
    !node.premium &&
    inRelayRegions(node.country, hopRegions) &&
    isCleanTcpNode(proxy, node)
  );
}

export function isRelayTargetCandidate(
  proxy: { name?: unknown; type?: unknown; network?: unknown; [key: string]: unknown },
  node: RuntimeNode,
  targetRegions: string[],
) {
  return (
    !node.premium &&
    inRelayRegions(node.country, targetRegions) &&
    isCleanTcpNode(proxy, node)
  );
}

export function extractRelayGroup(
  proxies: Array<{ name?: unknown; type?: unknown; network?: unknown; [key: string]: unknown }>,
  runtime: RuntimeNode[],
  hopRegions = relayRegionList(undefined, DEFAULT_RELAY_HOPS),
): ProxyGroup | null {
  const candidates: string[] = [];
  for (let i = 0; i < proxies.length; i++) {
    const proxy = proxies[i]!;
    const node = runtime[i]!;
    if (!isRelayHopCandidate(proxy, node, hopRegions)) continue;
    candidates.push(node.name);
  }
  const unique = uniqueStrings(candidates);
  if (!unique.length) return null;
  return {
    name: RELAY_GROUP,
    type: "url-test",
    proxies: unique,
    url: CHECK_URL,
    interval: 180,
    tolerance: 100,
  };
}

export function ensureTargetSelectors(
  regional: ProxyGroup[],
  dynamic: DynamicGroup[],
  targetRegions: string[],
  groupNameFlags = false,
): ProxyGroup[] {
  const selectors = [...regional];
  for (const code of targetRegions) {
    if (selectors.some((group) => group.country === code)) continue;
    const dynamicGroup = dynamic.find(
      (group) => !group.premium && group.country === code,
    );
    if (!dynamicGroup?.proxies.length) continue;
    const region = dynamicRegionMeta(code);
    selectors.push({
      name: regions.some((item) => item.code === code)
        ? selectorName(region, groupNameFlags)
        : `[地区·${region.short}] ${region.label.replace(/最佳低延迟$/, "节点")}`,
      type: "select",
      proxies: uniqueStrings([dynamicGroup.name, ...dynamicGroup.proxies]),
      country: code,
      ...(flagIconUrl(code) ? { icon: flagIconUrl(code) } : {}),
    });
  }
  return selectors;
}

// 每个目标大区单独做跳板组，具体 ⚡→ 副本只进入该组。默认手工选择落地出口。Each target region gets its own hop group of dialed clones; manual select is the default.
export function extractRelayTargetGroups(
  clonesByCountry: Map<string, string[]>,
  groupNameFlags = false,
  manual = true,
): ProxyGroup[] {
  const groups: ProxyGroup[] = [];
  for (const [code, clones] of clonesByCountry) {
    if (!clones.length) continue;
    const region = regionMeta(code);
    groups.push({
      name: relayTargetGroupName(region, groupNameFlags),
      type: manual ? "select" : "url-test",
      proxies: clones,
      ...(manual
        ? {}
        : { url: CHECK_URL, interval: 300, tolerance: 50 }),
      country: code,
      ...(flagIconUrl(code) ? { icon: flagIconUrl(code) } : {}),
    });
  }
  return groups;
}

// 手工大区只保留测速组、跳板组和直连节点。Manual region selectors list test groups plus direct nodes.
export function attachRelayTargetGroups(
  regional: ProxyGroup[],
  dynamic: DynamicGroup[],
  relayGroups: ProxyGroup[],
) {
  for (const group of regional) {
    const relay = relayGroups.find((item) => item.country === group.country);
    if (!relay) continue;
    const dynamicName = dynamic.find(
      (item) => !item.premium && item.country === group.country,
    )?.name;
    const rest = group.proxies.filter(
      (name) =>
        name !== dynamicName &&
        name !== relay.name &&
        !name.startsWith(RELAY_PREFIX),
    );
    group.proxies = uniqueStrings([
      ...(dynamicName ? [dynamicName] : []),
      relay.name,
      ...rest,
    ]);
  }
}

// 端口组只保留手工大区和未被手工大区覆盖的测速大区。Port groups list region selectors only.
export function portRegionChoices(
  regional: ProxyGroup[],
  dynamic: DynamicGroup[],
  dynamicGlobal = false,
) {
  const covered = new Set(
    regional.flatMap((group) =>
      group.proxies.filter((name) =>
        dynamic.some((item) => item.name === name),
      ),
    ),
  );
  return uniqueStrings([
    ...(dynamicGlobal &&
    dynamic.some((group) => group.name === DYNAMIC_GLOBAL_GROUP)
      ? [DYNAMIC_GLOBAL_GROUP]
      : []),
    ...regional.map((group) => group.name),
    ...dynamic
      .filter(
        (group) =>
          !group.premium &&
          group.name !== DYNAMIC_GLOBAL_GROUP &&
          !covered.has(group.name),
      )
      .map((group) => group.name),
  ]);
}
