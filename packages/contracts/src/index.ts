export * from "./commands";
export * from "./regions";
import { regionCodes } from "./regions";
import { z } from "zod";
export const member = z.object({
  id: z.number(),
  username: z.string(),
  role: z.enum(["admin", "user"]),
  active: z.boolean(),
  created: z.string(),
  tokenSuffix: z.string().optional(),
});
export const sourceFormat = z.enum([
  "clash",
  "sing-box",
  "base64",
  "socks5",
  "auto",
]);
export const sourceLink = z
  .object({
    format: sourceFormat,
    url: z
      .string()
      .trim()
      .min(1)
      .max(8192)
      .regex(/^[^\s\\]+$/),
  })
  .refine(({ format, url }) => {
    if (!URL.canParse(url)) return false;
    const address = new URL(url);
    if (!address.hostname) return false;
    if (format === "socks5")
      return (
        /^socks5:\/\//i.test(url) &&
        Number(address.port) > 0 &&
        !address.search &&
        ["", "/"].includes(address.pathname)
      );
    return /^https:\/\//i.test(url) && !address.username && !address.password;
  });
export type SourceLink = z.infer<typeof sourceLink>;
export const sourceLinks = z
  .array(sourceLink)
  .min(1)
  .max(8)
  .refine(
    (links) => new Set(links.map((link) => link.url)).size === links.length,
  );
export const downloadMode = z.enum([
  "direct-first",
  "proxy-first",
  "proxy-only",
  "direct-only",
]);
export type DownloadMode = z.infer<typeof downloadMode>;
export const source = z.object({
  downloadMode: downloadMode.default("direct-first"),
  id: z.number(),
  name: z.string(),
  code: z.string().regex(/^[A-Z0-9]{1,8}$/),
  shared: z.boolean(),
  enabled: z.boolean(),
  premium: z.boolean(),
  count: z.number(),
  remote: z.boolean(),
  formats: z.array(sourceFormat),
  revision: z.number().int(),
  subscribed: z.boolean(),
  status: z.string(),
  checked: z.string().nullable(),
  grants: z.array(z.number()).nullable().optional(),
  quota: z
    .object({
      used: z.number(),
      total: z.number(),
      expire: z.number().optional(),
    })
    .nullish(),
});
export const node = z.object({
  name: z.string(),
  type: z.string(),
  server: z.string().optional(),
  port: z.number().optional(),
  region: z.string(),
  source: z.string(),
  feed: z.number(),
  index: z.number(),
  premium: z.boolean().optional(),
  manual: z.boolean().optional(),
  dialer: z.boolean().optional(),
  latency: z.string().optional(),
  hop: z.enum(["direct", "relay", "unknown"]).optional(),
  entryRegion: z.string().nullable().optional(),
});
export const rule = z.object({
  domain: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/),
  target: z.enum(["DIRECT", "Proxy", "Premium", "REJECT"]),
});
import { ROUTE_GROUPS } from "./defaults";
const list = z
  .array(
    z
      .string()
      .min(1)
      .regex(/^[^,\r\n]+$/),
  )
  .default([]);
export const avatarUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => {
    if (!value) return true;
    if (!/^https:\/\//i.test(value) || !URL.canParse(value)) return false;
    const url = new URL(value);
    return !url.username && !url.password;
  });
export const group = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .regex(/^[^,\r\n]+$/),
  enabled: z.boolean().default(true),
  default_target: z.string().default("premium"),
  icon: avatarUrl.optional(),
  domains: list,
  exact_domains: list,
  keywords: list,
  ip_cidrs: list,
});
export type Group = z.infer<typeof group>;
export const groups = z
  .array(group)
  .refine(
    (items) =>
      new Set([
        "DIRECT",
        "REJECT",
        "Proxy",
        "Premium",
        ...items.map((x) => x.name),
      ]).size ===
      items.length + 4,
  );
export const defaultGroups = groups.parse(ROUTE_GROUPS);
export const settings = z.object({
  terminal: z.number().int().min(1).max(65535).optional(),
  groups: groups.default(defaultGroups),
  native: z.string().default(""),
  title: z.string().trim().min(1).max(128),
  port: z.number().int().min(1).max(65535),
  rules: z.array(rule).max(1000),
  sourceGroups: z.boolean().optional(),
  relayManual: z.boolean().optional(),
});
export const platform = z
  .object({
    regions: z.string().max(200).optional(),
    sourceGroups: z.boolean().optional(),
    registration: z.boolean().optional(),
    syncMinutes: z.number().int().min(5).max(1440).optional(),
    pingMinutes: z.number().int().min(0).max(1440).optional(),
    native: z.string().default(""),
    interval: z.number().int().min(1).max(168),
    target: z.enum(["clash", "stash", "sing-box", "base64"]),
    rules: z.array(rule).max(1000),
    relayHops: z.string().max(200).optional(),
    relayTargets: z.string().max(200).optional(),
    dynamicGlobal: z.boolean().optional(),
    relayPremium: z.boolean().optional(),
    groupNameFlags: z.boolean().optional(),
    nodeNameFlags: z.boolean().optional(),
    relayManual: z.boolean().optional(),
  })
  .refine(
    (value) => {
      const hops = new Set(regionCodes(value.relayHops ?? "HK,TW,SG,KR"));
      return regionCodes(value.relayTargets ?? "JP").every(
        (code) => !hops.has(code),
      );
    },
    { message: "跳板大区和目标大区不能重叠" },
  );
export const personalProfile = z
  .object({
    displayName: z
      .string()
      .trim()
      .max(32)
      .regex(/^[^\p{Cc}]*$/u),
    avatarUrl,
  })
  .strict();
export const workspace = z.object({
  platformRevision: z.string().optional(),
  theme: z.enum(["light", "dark", "system"]).nullish(),
  me: member.extend(personalProfile.partial().shape),
  members: z.array(member),
  sources: z.array(source),
  nodes: z.array(node),
  settings,
  platform,
});
export const newMember = z.object({
  username: z.string().regex(/^[a-z0-9_-]{3,32}$/),
  password: z.string().min(12).max(256).optional(),
});
export const newSource = z.object({
  downloadMode: downloadMode.optional(),
  name: z.string().trim().min(1).max(64),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{1,8}$/)
    .optional(),
  shared: z.boolean(),
  premium: z.boolean(),
  links: sourceLinks,
  grants: z.array(z.number().int().positive()).nullable().optional(),
});
export const keyInfo = z.object({
  id: z.number(),
  name: z.string(),
  kind: z.string(),
  created: z.string(),
  used: z.string().nullable(),
  expires: z.string().nullable(),
  profile: z.unknown().optional(),
});
export const security = z.object({
  password: z.boolean(),
  keys: z.array(keyInfo),
});
export const toggle = z.object({ enabled: z.boolean() });
export type Rule = z.infer<typeof rule>;
export type Workspace = z.infer<typeof workspace>;
export type ProxyConfig = {
  name: string;
  type: string;
  server?: string;
  port?: number;
  [key: string]: unknown;
};

export const syncAttempt = z.object({
  linkIndex: z.number().int(),
  redirectIndex: z.number().int(),
  route: z.enum(["direct", "proxy", "local"]),
  stage: z.enum([
    "dns",
    "address",
    "tcp",
    "tls",
    "http",
    "body",
    "parse",
    "save",
    "proxy",
    "unknown",
  ]),
  durationMs: z.number().nonnegative(),
  httpStatus: z.number().int().optional(),
  code: z.enum([
    "OK",
    "DNS_FAILED",
    "ADDRESS_BLOCKED",
    "TIMEOUT",
    "CONNECT_FAILED",
    "TLS_FAILED",
    "HTTP_STATUS",
    "BODY_TOO_LARGE",
    "BODY_FAILED",
    "INVALID_PROXY",
    "PARSE_FAILED",
    "NO_USABLE_NODES",
    "SAVE_FAILED",
    "UNKNOWN",
  ]),
});
export type SyncAttempt = z.infer<typeof syncAttempt>;
export const syncRecord = z.object({
  requestId: z.string().uuid(),
  trigger: z.enum(["manual", "batch", "scheduled"]),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  status: z.enum(["running", "success", "failed", "conflict", "unknown"]),
  before: z.number(),
  after: z.number().nullable(),
  count: z.number(),
  attempts: z.array(syncAttempt).max(96),
});
export type SyncRecord = z.infer<typeof syncRecord>;
export const syncHistory = z.object({
  lastSuccess: z.string().nullable(),
  items: z.array(syncRecord),
  total: z.number(),
  limit: z.number(),
  offset: z.number(),
});
export const probeResult = z.object({
  count: z.number(),
  types: z.array(z.string()),
  quota: source.shape.quota,
  attempts: z.array(syncAttempt).max(96),
  durationMs: z.number(),
});
export const probeFailure = probeResult
  .pick({ attempts: true, durationMs: true })
  .extend({ code: z.literal("PROBE_FAILED") });
