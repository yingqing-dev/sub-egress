import type { Group, Rule } from "@egress/contracts";
export function compile(
  groups: Group[],
  native: string,
  rules: Rule[],
  names: string[],
  tail: string | undefined,
  defaults: string[],
  aliases = { main: "Proxy", premium: "Premium" },
) {
  const active = groups.filter((g) => g.enabled);
  const expand = (s: string) =>
    s
      .replaceAll("__MAIN_PROXY__", aliases.main)
      .replace(/__(PREMIUM|AI)_PROXY__/g, aliases.premium)
      .replaceAll("__TAILSCALE_PROXY__", () => tail ?? "DIRECT");
  const selectors = active.map((g) => {
    const t = g.default_target;
    const preferred =
      t === "direct"
        ? "DIRECT"
        : t === "main"
          ? aliases.main
          : t === "__TAILSCALE_PROXY__"
            ? (tail ?? "DIRECT")
            : names.includes(t)
              ? t
              : aliases.premium;
    return {
      name: g.name,
      type: "select",
      proxies: [
        ...new Set([
          preferred,
          aliases.premium,
          aliases.main,
          "DIRECT",
          ...names,
        ]),
      ],
    };
  });
  const groupLines = (g: Group) => [
    ...g.domains.map((d) => "DOMAIN-SUFFIX," + d + "," + g.name),
    ...g.exact_domains.map((d) => "DOMAIN," + d + "," + g.name),
    ...g.keywords.map((d) => "DOMAIN-KEYWORD," + d + "," + g.name),
    ...g.ip_cidrs.map(
      (d) =>
        (d.includes(":") ? "IP-CIDR6," : "IP-CIDR,") +
        d +
        "," +
        g.name +
        ",no-resolve",
    ),
  ];
  const custom = native
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith("#"));
  const targetName = (target: string) =>
    target === "Proxy"
      ? aliases.main
      : target === "Premium"
        ? aliases.premium
        : target;
  const defaultLines = defaults
    .map(expand)
    .map((line) =>
      tail && line === "IP-CIDR,100.64.0.0/10,DIRECT,no-resolve"
        ? `IP-CIDR,100.64.0.0/10,${tail},no-resolve`
        : line,
    );
  const lines = [
    ...active
      .filter((g) => g.default_target === "__TAILSCALE_PROXY__")
      .flatMap(groupLines),
    ...custom.filter((s) => s.includes("__TAILSCALE_PROXY__")).map(expand),
    ...rules.map(
      (r) => "DOMAIN-SUFFIX," + r.domain + "," + targetName(r.target),
    ),
    ...custom.filter((s) => !s.includes("__TAILSCALE_PROXY__")).map(expand),
    ...active
      .filter((g) => g.default_target !== "__TAILSCALE_PROXY__")
      .flatMap(groupLines),
    ...defaultLines,
  ];
  const keys: Record<string, string> = {
    "DOMAIN-SUFFIX": "domain_suffix",
    DOMAIN: "domain",
    "DOMAIN-KEYWORD": "domain_keyword",
    "IP-CIDR": "ip_cidr",
    "IP-CIDR6": "ip_cidr",
    "DST-PORT": "port",
  };
  const allowedTargets = new Set([
    "DIRECT",
    "REJECT",
    aliases.main,
    aliases.premium,
    ...active.map((g) => g.name),
    ...names,
  ]);
  const sing = lines.flatMap((line) => {
    const [kind, value, target] = line.split(",");
    const key = kind && keys[kind];
    if (!key || !value || !target || !allowedTargets.has(target)) return [];
    return [
      {
        [key]: [key === "port" ? Number(value) : value],
        ...(target === "REJECT" ? { action: "reject" } : { outbound: target }),
      },
    ];
  });
  return { selectors, lines, sing };
}
