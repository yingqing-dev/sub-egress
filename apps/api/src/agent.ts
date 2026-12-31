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
  DEFAULT_RELAY_HOPS,
  DEFAULT_RELAY_TARGETS,
  relayRegionList,
  relayRegionsOverlap,
  sourceGroupsEnabled,
  relayManualEnabled,
} from "@egress/builders";
import {
  platformSnapshot,
  replacePlatform,
  saveSettings,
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
  origin?: string,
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
        selector: selectorName(region, value.groupNameFlags === true),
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
  app.get("/api/providers", async (c) => {
    const { value } = await platformSnapshot(db);
    const account = c.get("account");
    const platform = value.sourceGroups ?? true;
    const user = account.settings.sourceGroups;
    return c.json({
      platform,
      account: user ?? null,
      effective: sourceGroupsEnabled(value.sourceGroups, user),
      scope: "account",
    });
  });
  app.patch("/api/providers", async (c) => {
    const input = z
      .object({ sourceGroups: z.boolean().nullable() })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.text("供应商分组设置无效", 400);
    const account = c.get("account");
    const next = { ...account.settings };
    if (input.data.sourceGroups === null) delete next.sourceGroups;
    else next.sourceGroups = input.data.sourceGroups;
    await saveSettings(db, account.id, next);
    const { value } = await platformSnapshot(db);
    return c.json({
      platform: value.sourceGroups ?? true,
      account: next.sourceGroups ?? null,
      effective: sourceGroupsEnabled(value.sourceGroups, next.sourceGroups),
      scope: "account",
    });
  });
  app.patch("/api/admin/providers", async (c) => {
    if (c.get("account").role !== "admin") return c.text("无权限", 403);
    const input = z
      .object({ sourceGroups: z.boolean() })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.text("供应商分组设置无效", 400);
    const snapshot = await platformSnapshot(db);
    const next = { ...snapshot.value, sourceGroups: input.data.sourceGroups };
    if (!(await replacePlatform(db, snapshot.raw, next)))
      return c.text("平台配置已更新，请核对最新内容后重新保存。", 412);
    return c.json({
      platform: next.sourceGroups,
      account: c.get("account").settings.sourceGroups ?? null,
      effective: sourceGroupsEnabled(
        next.sourceGroups,
        c.get("account").settings.sourceGroups,
      ),
      scope: "platform",
    });
  });
  const relayState = (value: Workspace["platform"]) => {
    const hops = relayRegionList(value.relayHops, DEFAULT_RELAY_HOPS);
    const targets = relayRegionList(value.relayTargets, DEFAULT_RELAY_TARGETS);
    return {
      hops: hops.join(","),
      targets: targets.join(","),
      dynamicGlobal: value.dynamicGlobal === true,
      relayPremium: value.relayPremium !== false,
      groupNameFlags: value.groupNameFlags === true,
      nodeNameFlags: value.nodeNameFlags === true,
      relayManual: value.relayManual !== false,
      scope: "platform" as const,
    };
  };
  const relayAccountState = (
    value: Workspace["platform"],
    account: Workspace["settings"] | { relayManual?: boolean },
  ) => ({
    ...relayState(value),
    account: account.relayManual ?? null,
    effective: relayManualEnabled(value.relayManual, account.relayManual),
    scope: "account" as const,
  });
  const settingsState = (
    value: Workspace["platform"],
    account: Workspace["settings"],
  ) => ({
    platform: {
      target: value.target,
      interval: value.interval,
      regions: value.regions ?? "JP",
      registration: value.registration ?? false,
      sourceGroups: value.sourceGroups ?? true,
      relayHops: relayRegionList(value.relayHops, DEFAULT_RELAY_HOPS).join(","),
      relayTargets: relayRegionList(
        value.relayTargets,
        DEFAULT_RELAY_TARGETS,
      ).join(","),
      dynamicGlobal: value.dynamicGlobal === true,
      relayPremium: value.relayPremium !== false,
      groupNameFlags: value.groupNameFlags === true,
      nodeNameFlags: value.nodeNameFlags === true,
      relayManual: value.relayManual !== false,
      syncMinutes: value.syncMinutes ?? 120,
      pingMinutes: value.pingMinutes ?? 5,
    },
    account: {
      sourceGroups: account.sourceGroups ?? null,
      relayManual: account.relayManual ?? null,
      title: account.title,
      port: account.port,
      terminal: account.terminal ?? null,
    },
    effective: {
      sourceGroups: sourceGroupsEnabled(
        value.sourceGroups,
        account.sourceGroups,
      ),
      relayManual: relayManualEnabled(value.relayManual, account.relayManual),
    },
    scope: "account" as const,
  });
  app.get("/api/settings", async (c) => {
    const { value } = await platformSnapshot(db);
    return c.json(settingsState(value, c.get("account").settings));
  });
  app.patch("/api/admin/settings", async (c) => {
    if (c.get("account").role !== "admin") return c.text("无权限", 403);
    const input = z
      .object({
        target: z.enum(["clash", "stash", "sing-box", "base64"]).optional(),
        interval: z.number().int().min(1).max(168).optional(),
        registration: z.boolean().optional(),
        syncMinutes: z.number().int().min(5).max(1440).optional(),
        pingMinutes: z.number().int().min(0).max(1440).optional(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.text("平台设置无效", 400);
    const snapshot = await platformSnapshot(db);
    const next = {
      ...snapshot.value,
      ...(input.data.target !== undefined ? { target: input.data.target } : {}),
      ...(input.data.interval !== undefined
        ? { interval: input.data.interval }
        : {}),
      ...(input.data.registration !== undefined
        ? { registration: input.data.registration }
        : {}),
      ...(input.data.syncMinutes !== undefined
        ? { syncMinutes: input.data.syncMinutes }
        : {}),
      ...(input.data.pingMinutes !== undefined
        ? { pingMinutes: input.data.pingMinutes }
        : {}),
    };
    if (!(await replacePlatform(db, snapshot.raw, next)))
      return c.text("平台配置已更新，请核对最新内容后重新保存。", 412);
    return c.json(settingsState(next, c.get("account").settings));
  });
  app.get("/api/relay", async (c) => {
    const { value } = await platformSnapshot(db);
    return c.json(relayAccountState(value, c.get("account").settings));
  });
  app.patch("/api/admin/relay", async (c) => {
    if (c.get("account").role !== "admin") return c.text("无权限", 403);
    const input = z
      .object({
        hops: z.string().max(200).optional(),
        targets: z.string().max(200).optional(),
        dynamicGlobal: z.boolean().optional(),
        relayPremium: z.boolean().optional(),
        groupNameFlags: z.boolean().optional(),
        nodeNameFlags: z.boolean().optional(),
        relayManual: z.boolean().optional(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.text("跳板设置无效", 400);
    const snapshot = await platformSnapshot(db);
    const next = {
      ...snapshot.value,
      ...(input.data.hops !== undefined
        ? { relayHops: relayRegionList(input.data.hops, DEFAULT_RELAY_HOPS).join(",") }
        : {}),
      ...(input.data.targets !== undefined
        ? {
            relayTargets: relayRegionList(
              input.data.targets,
              DEFAULT_RELAY_TARGETS,
            ).join(","),
          }
        : {}),
      ...(input.data.dynamicGlobal !== undefined
        ? { dynamicGlobal: input.data.dynamicGlobal }
        : {}),
      ...(input.data.relayPremium !== undefined
        ? { relayPremium: input.data.relayPremium }
        : {}),
      ...(input.data.groupNameFlags !== undefined
        ? { groupNameFlags: input.data.groupNameFlags }
        : {}),
      ...(input.data.nodeNameFlags !== undefined
        ? { nodeNameFlags: input.data.nodeNameFlags }
        : {}),
      ...(input.data.relayManual !== undefined
        ? { relayManual: input.data.relayManual }
        : {}),
    };
    const hops = relayRegionList(next.relayHops, DEFAULT_RELAY_HOPS);
    const targets = relayRegionList(next.relayTargets, DEFAULT_RELAY_TARGETS);
    if (!hops.length || !targets.length)
      return c.text("跳板大区和目标大区不能为空", 400);
    if (relayRegionsOverlap(hops, targets).length)
      return c.text("跳板大区和目标大区不能重叠", 400);
    if (!(await replacePlatform(db, snapshot.raw, next)))
      return c.text("平台配置已更新，请核对最新内容后重新保存。", 412);
    return c.json(relayAccountState(next, c.get("account").settings));
  });
  app.patch("/api/relay", async (c) => {
    const input = z
      .object({ relayManual: z.boolean().nullable() })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.text("跳板选择方式无效", 400);
    const account = c.get("account");
    const next = { ...account.settings };
    if (input.data.relayManual === null) delete next.relayManual;
    else next.relayManual = input.data.relayManual;
    await saveSettings(db, account.id, next);
    const { value } = await platformSnapshot(db);
    return c.json(relayAccountState(value, next));
  });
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
      await generate(
        db,
        c.get("account"),
        value,
        options,
        (items) => {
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
        },
        origin,
      );
    return c.json({
      target,
      scope: "account",
      supportsGroups: target !== "base64",
      groups,
    });
  });
}
