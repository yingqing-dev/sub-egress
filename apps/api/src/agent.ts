import { z } from "zod";
import {
  regionCodes,
  regions,
  selectorName,
  commandNames,
  commands,
  type Workspace,
} from "@egress/contracts";
import { subscriptionOptions } from "@egress/core";
import {
  platformSnapshot,
  replacePlatform,
  visible,
  type DB,
} from "@egress/database";
import { digest, type Service } from "./auth";
import type { generateSubscription } from "./api";

export function revision(value: Workspace["platform"]) {
  return (
    '"' +
    digest(
      JSON.stringify(value, (_, v) =>
        v && typeof v === "object" && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      ),
    ) +
    '"'
  );
}
const codes = regions.map((r) => r.code);
const change = z
  .object({
    code: z
      .string()
      .toUpperCase()
      .refine((c) => codes.includes(c)),
    action: z.enum(["enable", "disable"]),
  })
  .strict();
const wildcard = (c: string) => c === "*" || c === "ALL";
export function regionPlan(
  configured: string | undefined,
  { code, action }: z.infer<typeof change>,
) {
  const before = configured ?? "JP";
  const current = regionCodes(before);
  const all = current.some(wildcard);
  const changed = (all || current.includes(code)) !== (action === "enable");
  const expanded = all && changed;
  const unknown = current.filter((c) => !wildcard(c) && !codes.includes(c));
  const after = !changed
    ? before
    : action === "enable"
      ? [...current, code].join(",")
      : (expanded ? [...codes, ...unknown] : current)
          .filter((c) => c !== code)
          .join(",");
  return {
    code,
    action,
    before,
    after,
    changed,
    scope: "platform",
    expanded,
    unknown,
  };
}

export function agentRoutes(
  app: Service,
  db: DB,
  generate: typeof generateSubscription,
) {
  app.get("/api/capabilities", (c) => {
    const { id, role, username } = c.get("account");
    return c.json({
      protocol: 1,
      id,
      username,
      role,
      operations: commandNames.filter((name) => {
        const policy = commands[name].policy;
        return (
          policy === "read" ||
          policy === "action" ||
          (policy === "platform" && role === "admin")
        );
      }),
    });
  });
  app.get("/api/regions", async (c) => {
    const { value } = await platformSnapshot(db);
    const configured = value.regions ?? "JP";
    const active = regionCodes(configured);
    const all = active.some(wildcard);
    const nodes = (await visible(db, c.get("account").id))
      .filter((s) => s.enabled && !s.premium)
      .flatMap((s) => s.proxies)
      .filter(
        (p) => !p.manual_only && !p.dialer_only && p.type !== "tailscale",
      );
    return c.json({
      configured,
      all,
      scope: "platform",
      countsScope: "account",
      regions: regions.map((region) => ({
        code: region.code,
        enabled: all || active.includes(region.code),
        selector: selectorName(region),
        count: nodes.filter(
          (n) => String(n.country_code ?? "").toUpperCase() === region.code,
        ).length,
      })),
    });
  });
  for (const preview of [true, false]) {
    app.on(
      preview ? "POST" : "PATCH",
      preview ? "/api/admin/regions/preview" : "/api/admin/regions",
      async (c) => {
        const input = change.safeParse(await c.req.json().catch(() => null));
        if (!input.success) return c.text("地区或操作无效", 400);
        const { value, raw } = await platformSnapshot(db);
        const plan = regionPlan(value.regions, input.data);
        if (plan.after.length > 200) return c.text("地区配置过长", 400);
        if (preview) return c.json({ ...plan, revision: revision(value) });
        const match = c.req.header("if-match");
        if (!match) return c.text("需要版本标识", 428);
        const next = plan.changed ? { ...value, regions: plan.after } : value;
        if (
          match !== revision(value) ||
          (plan.changed && !(await replacePlatform(db, raw, next)))
        )
          return c.text("配置已变更，请重新预览", 412);
        return c.json({ ...plan, revision: revision(next) });
      },
    );
  }
  app.get("/api/subscription/summary", async (c) => {
    const target = c.req.query("target") ?? "clash";
    if (!["clash", "flclash", "stash", "sing-box", "base64"].includes(target))
      return c.text("未知格式", 400);
    const options = subscriptionOptions({ target }, "", target)!;
    const { value } = await platformSnapshot(db);
    const groups: {
      name: string;
      type: string;
      count: number;
      first: string | null;
      references: string[];
    }[] = [];
    if (target !== "base64")
      await generate(db, c.get("account"), value, options, (items) => {
        const names = new Set(items.map((g) => g.name));
        const nodes = new Map<string, number>();
        for (const { name, type, proxies } of items) {
          const first = proxies[0];
          let preferred = first ?? null;
          if (
            first &&
            !names.has(first) &&
            !["DIRECT", "direct", "REJECT"].includes(first)
          ) {
            if (!nodes.has(first)) nodes.set(first, nodes.size + 1);
            preferred = "node:" + nodes.get(first);
          }
          groups.push({
            name,
            type,
            count: proxies.length,
            first: preferred,
            references: proxies.filter((p) => names.has(p)),
          });
        }
      });
    return c.json({
      target,
      scope: "account",
      supportsGroups: target !== "base64",
      groups,
    });
  });
}
