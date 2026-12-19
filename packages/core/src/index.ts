import type { Rule } from "@egress/contracts";
export function resolveDomain(input: string, rules: Rule[]) {
  const domain = input.trim().toLowerCase().replace(/\.$/, "");
  return (
    rules.find((r) => domain === r.domain || domain.endsWith("." + r.domain))
      ?.target ?? "Proxy"
  );
}
export function subscriptionOptions(
  query: Record<string, string>,
  agent: string,
  fallback: string,
) {
  const target = (query.target || query.type || fallback).toLowerCase();
  const explicit = query.client?.trim().toLowerCase();
  const client =
    explicit && ["stash", "flclash", "clash"].includes(explicit)
      ? explicit
      : target === "stash" || /stash/i.test(agent)
        ? "stash"
        : /flclash/i.test(agent)
          ? "flclash"
          : "clash";
  const format = ["sing-box", "singbox", "sb"].includes(target)
    ? "sing-box"
    : ["base64", "uri", "txt"].includes(target)
      ? "base64"
      : "clash";
  const hostname = query.ts_hostname?.trim();
  const flag = query.include_tailscale?.toLowerCase() ?? "false";
  if (
    ![
      "1",
      "0",
      "true",
      "false",
      "on",
      "off",
      "y",
      "n",
      "yes",
      "no",
      "t",
      "f",
    ].includes(flag)
  )
    return null;
  if (
    format === "clash" &&
    hostname &&
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(hostname)
  )
    return null;
  return {
    format,
    client,
    hostname,
    include: ["1", "true", "on", "y", "yes", "t"].includes(flag),
    title: query.name || query.title,
  };
}
