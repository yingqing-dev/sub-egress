import { createPublicKey } from "node:crypto";
import { z } from "zod";
import {
  archiveRows,
  credentials,
  users,
  feeds,
  defaults,
  globals,
  type Postgres,
} from "./index";
import { groups, platform, type Rule } from "@egress/contracts";
const id = z.number().int().positive();
const optionalText = z.string().nullish();
const snapshot = z.object({
  users: z.array(
    z.object({
      id,
      username: z.string(),
      password_hash: optionalText,
      role: z.enum(["user", "admin"]),
      is_active: z.boolean(),
      sub_hash_token: z.string().min(1).max(64),
      subscription_title: z.string(),
      created_at: z.string(),
      custom_rules: optionalText,
      custom_route_groups: groups.nullish(),
      clash_mixed_port: optionalText,
      clash_terminal_port: optionalText,
      theme_mode: z.enum(["dark", "light", "system"]).nullish(),
      disabled_shared_sources: optionalText,
      fake_ip_bypass_domains: optionalText,
      custom_proxy_domains: optionalText,
      custom_premium_domains: optionalText,
      oauth_provider: optionalText,
      oauth_id: optionalText,
    }),
  ),
  sources: z.array(
    z.object({
      id,
      name: z.string(),
      url: optionalText,
      is_shared: z.boolean(),
      owner_user_id: id.nullable(),
      enabled: z.boolean(),
      deleted_at: optionalText,
      share_scope: z.enum(["all", "selected"]),
      tier: z.enum(["premium", "standard"]),
      status: optionalText,
      last_sync_at: optionalText,
      traffic_used: z.coerce.number().nullish(),
      traffic_total: z.coerce.number().nullish(),
      expire_at: optionalText,
    }),
  ),
  source_user_grants: z.array(z.object({ source_id: id, user_id: id })),
  nodes: z.array(
    z.object({
      id: id.optional(),
      source_id: id,
      display_name: z.string(),
      country_code: optionalText,
      original_name: optionalText,
      config_json: z.looseObject({
        type: z.string(),
        port: z.number().optional(),
        server: z.string().optional(),
      }),
      latency: z.number().nullish(),
      latency_status: optionalText,
    }),
  ),
  settings: z.array(z.object({ key: z.string(), value: z.string() })),
  passkey_credentials: z
    .array(
      z.object({
        user_id: id,
        credential_id: z.string().min(1),
        public_key: z.string().min(1),
        sign_count: z.coerce.number().int().nonnegative().default(0),
        name: z.string().default("我的通行密钥"),
        created_at: z.string(),
        last_used_at: optionalText,
      }),
    )
    .default([]),
  oauth_identities: z
    .array(
      z.object({
        user_id: id,
        provider: z.string().min(1),
        issuer: z.string().min(1),
        subject: z.string().min(1),
        profile: z.unknown().optional(),
        created_at: z.string(),
      }),
    )
    .default([]),
  api_tokens: z
    .array(
      z.object({
        user_id: id,
        name: z.string(),
        token_hash: z.string().min(1),
        expires_at: optionalText,
        last_used_at: optionalText,
        revoked_at: optionalText,
        created_at: z.string(),
      }),
    )
    .default([]),
  archive_rows: z
    .array(
      z.object({
        table_name: z.string().min(1),
        record_key: z.string().min(1),
        payload: z.record(z.string(), z.unknown()),
      }),
    )
    .default([]),
});
function domains(raw: string | null | undefined, target: Rule["target"]) {
  return (raw ?? "")
    .split(/[,;\n]/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .map((domain) => ({ domain, target }));
}
export function latencyLabel(
  latency: number | null | undefined,
  status: string | null | undefined,
) {
  if (status === "ok" && latency != null)
    return Number(latency.toFixed(1)) + " ms";
  return (
    {
      timeout: "超时",
      refused: "连接被拒绝",
      tls_error: "证书异常",
      error: "不可达",
      ok: "未测速",
    } as Record<string, string>
  )[status ?? ""];
}
export function toCosePublicKey(pem: string) {
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== "ec") throw Error("仅支持 EC 通行密钥");
  const jwk = key.export({ format: "jwk" }) as {
    crv?: string;
    x?: string;
    y?: string;
  };
  if (jwk.crv !== "P-256" || !jwk.x || !jwk.y)
    throw Error("仅支持 P-256 通行密钥");
  const x = Buffer.from(jwk.x, "base64url");
  const y = Buffer.from(jwk.y, "base64url");
  if (x.length !== 32 || y.length !== 32) throw Error("通行密钥公钥长度错误");
  return Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
    x,
    Buffer.from([0x22, 0x58, 0x20]),
    y,
  ]).toString("base64");
}
function profileObject(raw: unknown) {
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      const value = JSON.parse(raw);
      return value && typeof value === "object"
        ? (value as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return {};
}
function identityKey(provider: string, issuer: string, subject: string) {
  if (provider === "github") return "github:" + subject;
  if (provider !== "oidc") throw Error("不支持的第三方身份类型");
  return "oidc:" + JSON.stringify([issuer, subject]);
}
function identityName(
  provider: string,
  profile: Record<string, unknown>,
  fallback: string,
) {
  const label =
    profile.login ??
    profile.preferred_username ??
    profile.username ??
    profile.name ??
    profile.email ??
    fallback;
  return (provider === "github" ? "GitHub" : "OIDC") + " · " + String(label);
}
// Input must come from a single consistent snapshot. Never merge with demo accounts.
export async function importSnapshot(db: Postgres, input: unknown) {
  const data = snapshot.parse(input);
  const values = Object.fromEntries(data.settings.map((s) => [s.key, s.value]));
  await db.transaction(async (tx) => {
    if (
      (await tx.select({ id: users.id }).from(users).limit(1)).length ||
      (await tx.select({ id: feeds.id }).from(feeds).limit(1)).length
    )
      throw Error("目标库必须为空");
    const mapping = new Map<number, number>();
    for (const u of data.users) {
      const [row] = await tx
        .insert(users)
        .values({
          username: u.username,
          password: u.password_hash ?? null,
          role: u.role,
          active: u.is_active,
          token: u.sub_hash_token,
          theme: u.theme_mode ?? "system",
          created: u.created_at,
          settings: {
            groups: u.custom_route_groups ?? defaults.groups,
            native: u.custom_rules ?? values.custom_rules ?? "",
            title: u.subscription_title,
            port: Number(u.clash_mixed_port) || defaults.port,
            terminal: Number(u.clash_terminal_port) || 7898,
            rules: [
              ...domains(
                u.fake_ip_bypass_domains ?? values.fake_ip_bypass_domains,
                "DIRECT",
              ),
              ...domains(
                u.custom_proxy_domains ?? values.custom_proxy_domains,
                "Proxy",
              ),
              ...domains(u.custom_premium_domains, "Premium"),
            ],
          },
        })
        .returning();
      if (!row || mapping.has(u.id)) throw Error("用户映射失败");
      mapping.set(u.id, row.id);
    }
    function account(key: number | null) {
      const result = key && mapping.get(key);
      if (!result) throw Error("订阅源缺少所属账号");
      return result;
    }
    for (const passkey of data.passkey_credentials) {
      await tx.insert(credentials).values({
        owner: account(passkey.user_id),
        kind: "passkey",
        key: "pk:" + passkey.credential_id,
        name: passkey.name,
        secret: toCosePublicKey(passkey.public_key),
        counter: passkey.sign_count,
        used: passkey.last_used_at ? new Date(passkey.last_used_at) : null,
        created: new Date(passkey.created_at),
      });
    }
    const identityKeys = new Set<string>();
    for (const identity of data.oauth_identities) {
      const owner = account(identity.user_id);
      const key = identityKey(
        identity.provider,
        identity.issuer,
        identity.subject,
      );
      const profile = profileObject(identity.profile);
      await tx.insert(credentials).values({
        owner,
        kind: identity.provider,
        key,
        name: identityName(
          identity.provider,
          profile,
          data.users.find((user) => user.id === identity.user_id)?.username ??
            "已绑定身份",
        ),
        secret: identity.profile ? JSON.stringify(profile) : null,
        created: new Date(identity.created_at),
      });
      identityKeys.add(key);
    }
    for (const user of data.users) {
      if (user.oauth_provider !== "github" || !user.oauth_id) continue;
      const key = "github:" + user.oauth_id;
      if (identityKeys.has(key)) continue;
      await tx.insert(credentials).values({
        owner: account(user.id),
        kind: "github",
        key,
        name: "GitHub · " + user.username,
        created: new Date(user.created_at),
      });
      identityKeys.add(key);
    }
    for (const token of data.api_tokens) {
      if (token.revoked_at) continue;
      await tx.insert(credentials).values({
        owner: account(token.user_id),
        kind: "api",
        key: token.token_hash,
        name: token.name,
        expires: token.expires_at ? new Date(token.expires_at) : null,
        used: token.last_used_at ? new Date(token.last_used_at) : null,
        created: new Date(token.created_at),
      });
    }
    for (const s of data.sources) {
      if (s.is_shared !== (s.owner_user_id === null))
        throw Error("订阅源所属范围不一致");
      const nodes = data.nodes.filter((n) => n.source_id === s.id);
      await tx.insert(feeds).values({
        name: s.name,
        urls:
          s.url
            ?.split(/\s+/)
            .filter((url) => url.startsWith("https://"))
            .map((url) => ({ url, format: "auto" as const })) ?? [],
        owner: s.is_shared ? null : account(s.owner_user_id),
        premium: s.tier === "premium",
        enabled: s.enabled,
        removed: s.deleted_at ? new Date(s.deleted_at) : null,
        grants:
          s.share_scope === "all"
            ? null
            : data.source_user_grants
                .filter((g) => g.source_id === s.id)
                .map((g) => account(g.user_id)),
        disabled: data.users
          .filter((u) =>
            u.disabled_shared_sources?.split(",").map(Number).includes(s.id),
          )
          .map((u) => account(u.id)),
        status: s.status ?? "local",
        checked: s.last_sync_at ? new Date(s.last_sync_at) : null,
        quota: {
          used: s.traffic_used ?? 0,
          total: s.traffic_total ?? 0,
          expire: s.expire_at
            ? Math.floor(Date.parse(s.expire_at) / 1000)
            : undefined,
        },
        latency: Object.fromEntries(
          nodes.flatMap((n, index) => {
            const label = latencyLabel(n.latency, n.latency_status);
            return label ? [[index, label]] : [];
          }),
        ),
        proxies: nodes.map((n) => ({
          ...n.config_json,
          legacy_order: n.id,
          original_name: n.original_name ?? n.config_json.name,
          country_code: n.country_code ?? n.config_json.country_code,
          name: n.display_name,
        })),
      });
    }
    for (const row of data.archive_rows) {
      await tx.insert(archiveRows).values({
        tableName: row.table_name,
        recordKey: row.record_key,
        payload: row.payload,
      });
    }
    await tx.update(globals).set({
      value: platform.parse({
        native: values.admin_rules ?? "",
        regions: values.region_selector_countries ?? "JP",
        target: values.default_target ?? "clash",
        interval: Number(values.update_interval ?? 12),
        syncMinutes: 120,
        pingMinutes: 5,
        rules: [
          ...domains(values.admin_direct_domains, "DIRECT"),
          ...domains(values.admin_proxy_domains, "Proxy"),
          ...domains(values.admin_premium_domains, "Premium"),
        ],
      }),
    });
  });
}
