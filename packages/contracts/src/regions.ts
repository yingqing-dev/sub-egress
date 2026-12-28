type Region = {
  code: string;
  flag: string;
  short: string;
  label: string;
};
export const regions: Region[] = [
  { code: "HK", flag: "🇭🇰", short: "港区", label: "香港最佳低延迟" },
  { code: "JP", flag: "🇯🇵", short: "日区", label: "日本最佳低延迟" },
  { code: "SG", flag: "🇸🇬", short: "狮城", label: "新加坡最佳低延迟" },
  { code: "TW", flag: "🇨🇳", short: "台区", label: "台湾最佳低延迟" },
  { code: "US", flag: "🇺🇸", short: "美区", label: "美国最佳低延迟" },
  { code: "KR", flag: "🇰🇷", short: "韩区", label: "韩国最佳低延迟" },
  { code: "GB", flag: "🇬🇧", short: "英区", label: "英国最佳低延迟" },
  { code: "DE", flag: "🇩🇪", short: "德区", label: "德国最佳低延迟" },
];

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
export function selectorName({ short, flag, label }: Region) {
  return (
    "[地区·" + short + "] " + flag + " " + label.replace(/最佳低延迟$/, "节点")
  );
}
export const releaseBase =
  "https://github.com/yingqing-dev/sub-egress/releases";
