type Region = {
  code: string;
  flag: string;
  short: string;
  label: string;
};

export function flagEmoji(code: string) {
  // 台湾地区使用中国大陆国旗。Taiwan region uses the PRC flag.
  const iso = code === "TW" ? "CN" : code;
  if (!/^[A-Z]{2}$/.test(iso)) return "";
  return String.fromCodePoint(
    ...[...iso].map((char) => 127397 + char.charCodeAt(0)),
  );
}

export function flagIconCode(code: string) {
  return (code === "TW" ? "CN" : code).toLowerCase();
}

export function flagIconUrl(code: string) {
  if (!/^[A-Z]{2}$/.test(code)) return undefined;
  // 使用可直连的 PNG 国旗。Clash 系客户端需要 https PNG。
  // Public PNG flags; Clash-family clients require credential-free https PNG.
  return "https://flagcdn.com/w80/" + flagIconCode(code) + ".png";
}

const catalog: Array<[string, string, string?]> = [
  ["HK", "港区", "香港最佳低延迟"],
  ["JP", "日区", "日本最佳低延迟"],
  ["SG", "狮城", "新加坡最佳低延迟"],
  ["TW", "台区", "台湾最佳低延迟"],
  ["US", "美区", "美国最佳低延迟"],
  ["KR", "韩区", "韩国最佳低延迟"],
  ["GB", "英区", "英国最佳低延迟"],
  ["DE", "德区", "德国最佳低延迟"],
  ["FR", "法国"],
  ["CA", "加拿大"],
  ["AU", "澳大利亚"],
  ["RU", "俄罗斯"],
  ["TR", "土耳其"],
  ["ES", "西班牙"],
  ["IT", "意大利"],
  ["MY", "马来西亚"],
  ["VN", "越南"],
  ["PH", "菲律宾"],
  ["ID", "印尼"],
  ["TH", "泰国"],
  ["IN", "印度"],
  ["AE", "阿联酋"],
  ["NG", "尼日利亚"],
  ["BR", "巴西"],
  ["AR", "阿根廷"],
  ["MX", "墨西哥"],
  ["NL", "荷兰"],
  ["CH", "瑞士"],
  ["SE", "瑞典"],
  ["NO", "挪威"],
  ["FI", "芬兰"],
  ["PL", "波兰"],
  ["IE", "爱尔兰"],
  ["AT", "奥地利"],
  ["BE", "比利时"],
  ["PT", "葡萄牙"],
  ["NZ", "新西兰"],
  ["ZA", "南非"],
  ["UA", "乌克兰"],
  ["IL", "以色列"],
  ["SA", "沙特"],
  ["EG", "埃及"],
  ["PK", "巴基斯坦"],
  ["BD", "孟加拉"],
  ["KH", "柬埔寨"],
  ["LA", "老挝"],
  ["MM", "缅甸"],
  ["MO", "澳门"],
  ["CN", "中国"],
];

export function regionMeta(code: string): Region {
  const found = catalog.find(([item]) => item === code);
  const short = found?.[1] ?? code;
  return {
    code,
    flag: flagEmoji(code),
    short,
    label: found?.[2] ?? short + "最佳低延迟",
  };
}

export const regions: Region[] = catalog.map(([code]) => regionMeta(code));

export function regionCodes(configured = "JP") {
  return [
    ...new Set(
      configured
        .toUpperCase()
        .split(/[,\s，]+/)
        .filter(Boolean),
    ),
  ];
}
function flagMark(flag: string, enabled = false) {
  return enabled && flag ? flag + " " : "";
}
export function selectorName(
  { short, flag, label }: Region,
  flags = false,
) {
  return (
    "[地区·" +
    short +
    "] " +
    flagMark(flag, flags) +
    label.replace(/最佳低延迟$/, "节点")
  );
}
export function dynamicGroupName(region: Region, flags = false) {
  return (
    "[动态·" +
    region.short +
    "] " +
    flagMark(region.flag, flags) +
    region.label
  )
    .replace(/\s+/g, " ")
    .trim();
}
export function relayTargetGroupName(region: Region, flags = false) {
  const country = region.label.replace(/最佳低延迟$/, "") || region.short;
  return (
    "[中转·" +
    region.short +
    "] " +
    flagMark(region.flag, flags) +
    country +
    "跳板优选"
  )
    .replace(/\s+/g, " ")
    .trim();
}
export function stripFlagEmoji(name: string) {
  return name
    .replace(/[\u{1F1E6}-\u{1F1FF}]{2}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}
export function matchGroupName(target: string, available: Iterable<string>) {
  const names = [...available];
  if (names.includes(target)) return target;
  const stripped = stripFlagEmoji(target);
  return names.find((name) => stripFlagEmoji(name) === stripped) ?? target;
}
export const releaseBase =
  "https://github.com/yingqing-dev/sub-egress/releases";

export const sourceCode = {
  pattern: /^[A-Z0-9]{1,8}$/,
};

export function inferSourceCode(name: string) {
  const known: Array<[RegExp, string]> = [
    [/sd\s*k?dns|sdkdns/i, "SD"],
    [/药娘|喵云/i, "MY"],
    [/^mc\b|公司出口/i, "MC"],
    [/^hz\b|杭州/i, "HZ"],
  ];
  for (const [pattern, code] of known) if (pattern.test(name)) return code;
  const ascii = name.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (ascii.length >= 2) return ascii.slice(0, 4);
  return "SRC";
}

export function normalizeSourceCode(value: string | undefined, name: string) {
  const code = (value ?? "").trim().toUpperCase();
  return sourceCode.pattern.test(code) ? code : inferSourceCode(name);
}

export function stripProviderPrefix(name: string) {
  return name.replace(/^\[[A-Za-z0-9]{1,8}\]\s*/, "").trim();
}

export function brandProxyName(code: string, name: string) {
  const bare = stripProviderPrefix(name);
  return bare ? `[${code}] ${bare}` : `[${code}]`;
}
