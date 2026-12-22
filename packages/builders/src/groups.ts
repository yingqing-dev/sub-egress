export const PREMIUM_GROUP = "精选高级";
export const MANUAL_GROUP = "[手动] 专用节点";
export const DYNAMIC_PREMIUM_GROUP = "[动态·精选高级] ⭐ 精选高级主备";
export const DYNAMIC_GLOBAL_GROUP = "[动态·全局] 🌐 日常全网优选";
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
  premium: boolean;
};

type Region = {
  code: string;
  flag: string;
  short: string;
  label: string;
};
const regions: Region[] = [
  { code: "HK", flag: "🇭🇰", short: "港区", label: "香港最佳低延迟" },
  { code: "JP", flag: "🇯🇵", short: "日区", label: "日本最佳低延迟" },
  { code: "SG", flag: "🇸🇬", short: "狮城", label: "新加坡最佳低延迟" },
  { code: "TW", flag: "🇨🇳", short: "台区", label: "台湾最佳低延迟" },
  { code: "US", flag: "🇺🇸", short: "美区", label: "美国最佳低延迟" },
  { code: "KR", flag: "🇰🇷", short: "韩区", label: "韩国最佳低延迟" },
  { code: "GB", flag: "🇬🇧", short: "英区", label: "英国最佳低延迟" },
  { code: "DE", flag: "🇩🇪", short: "德区", label: "德国最佳低延迟" },
];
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
export function extractSourceGroups(nodes: RuntimeNode[]): DynamicGroup[] {
  const grouped = new Map<
    string,
    { code: string; premium: boolean; names: string[] }
  >();
  for (const node of nodes) {
    if (node.manual || node.dialer) continue;
    const code =
      node.name.match(/^\[([A-Za-z0-9]+)\]/)?.[1]?.toUpperCase() ?? "OTHER";
    const key = (node.premium ? "premium:" : "standard:") + code;
    const entry = grouped.get(key) ?? {
      code,
      premium: node.premium,
      names: [],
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
  }));
}
export function extractRegionSelectors(
  dynamic: DynamicGroup[],
  configured: string,
): ProxyGroup[] {
  const values = configured
    .toUpperCase()
    .split(/[,\s，]+/)
    .map((value) => value.trim())
    .filter(Boolean);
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
      name: `[地区·${region.short}] ${region.flag} ${region.label.replace(
        /最佳低延迟$/,
        "",
      )}节点`,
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
