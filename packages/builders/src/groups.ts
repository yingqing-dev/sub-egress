import { regions, regionCodes, selectorName } from "@egress/contracts";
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
};

export type ProxyGroup = {
  name: string;
  type: "select" | "url-test" | "fallback";
  proxies: string[];
  icon?: string;
  url?: string;
  interval?: number;
  tolerance?: number;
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
export function extractDynamicGroups(nodes: RuntimeNode[]): DynamicGroup[] {
  const standard = nodes.filter(
    (node) => !node.premium && !node.manual && !node.dialer,
  );
  const premium = nodes.filter(
    (node) => node.premium && !node.manual && !node.dialer,
  );
  const groups: DynamicGroup[] = [];
  for (const region of regions) {
    const names = standard
      .filter((node) => node.country === region.code)
      .map((node) => node.name);
    if (!names.length) continue;
    groups.push({
      name: `[动态·${region.short}] ${region.flag} ${region.label}`,
      type: "url-test",
      proxies: names,
      url: CHECK_URL,
      interval: 300,
      tolerance: 50,
      country: region.code,
      premium: false,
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
  if (standard.length) {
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
function providerCode(name: string) {
  // 显示名前缀不参与供应商识别。Display prefixes are not part of the provider code.
  const bare = name.startsWith(HOP_PREFIX)
    ? name.slice(HOP_PREFIX.length)
    : name.startsWith(RELAY_PREFIX)
      ? name.slice(RELAY_PREFIX.length)
      : name;
  return bare.match(/^\[([A-Za-z0-9]+)\]/)?.[1]?.toUpperCase() ?? "OTHER";
}
export function extractSourceGroups(nodes: RuntimeNode[]): DynamicGroup[] {
  const grouped = new Map<
    string,
    { code: string; premium: boolean; names: string[] }
  >();
  for (const node of nodes) {
    if (node.manual || node.dialer) continue;
    const code = providerCode(node.name);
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
export function extractRegionSelectors(
  dynamic: DynamicGroup[],
  configured: string,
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
      name: selectorName(region),
      type: "select",
      proxies: uniqueStrings([dynamicGroup.name, ...dynamicGroup.proxies]),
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
  const candidates =
    target === "direct"
      ? [direct, main, premium, ...extra]
      : target === "main"
        ? [main, premium, direct, ...extra]
        : target === "premium"
          ? [premium, main, direct, ...extra]
          : target && available.has(target)
            ? [target, ...defaults, ...extra]
            : [...defaults, ...extra];
  return uniqueStrings(candidates);
}

const RELAY_REGIONS = new Set(["HK", "TW", "SG", "KR"]);
const RELAY_TCP_TYPES = new Set(["anytls", "vless", "vmess", "trojan", "ss"]);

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

export function extractRelayGroup(
  proxies: Array<{ name?: unknown; type?: unknown; network?: unknown; [key: string]: unknown }>,
  runtime: RuntimeNode[],
): ProxyGroup | null {
  const candidates: string[] = [];
  for (let i = 0; i < proxies.length; i++) {
    const proxy = proxies[i]!;
    const node = runtime[i]!;
    if (node.premium) continue;
    if (!RELAY_REGIONS.has(node.country)) continue;
    if (!isCleanTcpNode(proxy, node)) continue;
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
