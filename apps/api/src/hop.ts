/**
 * 探测节点入口归属地，判断机场是否自带中转。
 * Probe node entry geolocation to detect provider-side relays.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { country } from "@egress/parsers";
import type { ProxyConfig } from "@egress/contracts";

export type HopKind = "direct" | "relay" | "unknown";
export type HopLocator = {
  resolve(host: string): Promise<string | null>;
  country(ip: string): Promise<string | null>;
};

const geoCache = new Map<string, string | null>();

async function resolveHost(host: string) {
  const name = host.replace(/^\[|\]$/g, "");
  if (!name || name.endsWith(".invalid")) return null;
  if (isIP(name)) return name;
  try {
    const answers = await lookup(name, { all: true });
    return answers.find((item) => isIP(item.address) === 4)?.address ?? null;
  } catch {
    return null;
  }
}

async function locateCountry(ip: string) {
  if (geoCache.has(ip)) return geoCache.get(ip) ?? null;
  try {
    const response = await fetch(
      "http://ip-api.com/json/" +
        encodeURIComponent(ip) +
        "?fields=status,countryCode",
      { signal: AbortSignal.timeout(8000) },
    );
    const data = (await response.json()) as {
      status?: string;
      countryCode?: string;
    };
    const code =
      data.status === "success" && data.countryCode
        ? data.countryCode.toUpperCase()
        : null;
    // 只缓存成功结果，超时或限流后允许下次再探。Cache successful lookups only.
    if (code) geoCache.set(ip, code);
    return code;
  } catch {
    return null;
  }
}

export const defaultLocator: HopLocator = {
  resolve: resolveHost,
  country: locateCountry,
};

function nameRegion(proxy: ProxyConfig) {
  return String(proxy.country_code ?? country(String(proxy.name))).toUpperCase();
}

function skipInspect(proxy: ProxyConfig) {
  return (
    !proxy.server ||
    proxy.type === "tailscale" ||
    Boolean(proxy.manual_only) ||
    Boolean(proxy.dialer_only)
  );
}

export async function inspectProxyHop(
  proxy: ProxyConfig,
  locator: HopLocator = defaultLocator,
) {
  const checked = new Date().toISOString();
  if (skipInspect(proxy))
    return {
      hop: "unknown" as const,
      entry_country: null,
      hop_checked: checked,
    };
  const ip = await locator.resolve(String(proxy.server));
  const entry = ip ? await locator.country(ip) : null;
  const named = nameRegion(proxy);
  if (!entry || !named || named === "OTHER")
    return {
      hop: "unknown" as const,
      entry_country: entry,
      hop_checked: checked,
    };
  return {
    hop: (entry === named ? "direct" : "relay") as HopKind,
    entry_country: entry,
    hop_checked: checked,
  };
}

export async function inspectHops(
  proxies: ProxyConfig[],
  locator: HopLocator = defaultLocator,
) {
  const result = proxies.map((proxy) => ({ ...proxy }));
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(8, result.length) }, async () => {
      while (cursor < result.length) {
        const index = cursor++;
        const proxy = result[index]!;
        Object.assign(proxy, await inspectProxyHop(proxy, locator));
      }
    }),
  );
  return result;
}

export function reuseHop(
  proxies: ProxyConfig[],
  previous: ProxyConfig[],
) {
  const prior = new Map(
    previous.map((proxy) => [
      JSON.stringify([proxy.type, proxy.original_name ?? proxy.name]),
      proxy,
    ]),
  );
  return proxies.map((proxy) => {
    const old = prior.get(
      JSON.stringify([proxy.type, proxy.original_name ?? proxy.name]),
    );
    if (
      old &&
      old.hop === proxy.hop &&
      old.entry_country === proxy.entry_country &&
      old.hop_checked
    )
      return { ...proxy, hop_checked: old.hop_checked };
    return proxy;
  });
}

export function needsHopInspect(proxies: ProxyConfig[]) {
  return proxies.some((proxy) => {
    if (!proxy.hop_checked) return true;
    // 入口未知时继续重试，避免一次超时后永久停在 unknown。Retry unknown hops with no entry region.
    return (
      !skipInspect(proxy) && proxy.hop === "unknown" && !proxy.entry_country
    );
  });
}
