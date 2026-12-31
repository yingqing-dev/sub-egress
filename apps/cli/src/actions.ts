import {
  explain,
  humanQuota,
  readHistory,
  probe,
  refreshSource,
} from "./sources";
import { join } from "node:path";
import { isIP } from "node:net";
import { domainToASCII } from "node:url";
import { downloadMode, type Workspace } from "@egress/contracts";
import { connect, logout, profileName, type RequestApi } from "./client";
import { Failure, integer, usage, type parse } from "./commands";
import { base, privateDirectory, read, save, regular } from "./files";
type Input = ReturnType<typeof parse>;
type Connection = Awaited<ReturnType<typeof connect>>;
type Regions = {
  configured: string;
  all: boolean;
  regions: {
    code: string;
    enabled: boolean;
    selector: string;
    count: number;
  }[];
};
type Summary = {
  target: string;
  supportsGroups: boolean;
  groups: {
    name: string;
    first: string | null;
    count: number;
    type: string;
    references: string[];
  }[];
};
type Plan = {
  action: string;
  code: string;
  before: string;
  after: string;
  expanded: boolean;
  changed: boolean;
  unknown: string[];
  revision: string;
};
type SavedPlan = Plan & {
  profile: string;
  server: string;
  id: number;
  expires: number;
};
function paginate(items: unknown[], options: Input["options"]) {
  const limit = integer(options.limit ?? "50", 1, 500);
  const offset = integer(options.offset ?? "0");
  return {
    total: items.length,
    offset,
    limit,
    items: items.slice(offset, offset + limit),
  };
}
function sourceInfo(s: Workspace["sources"][number]) {
  const {
    id,
    name,
    enabled,
    subscribed,
    shared,
    premium,
    count,
    checked,
    status,
    remote,
    revision,
  } = s;
  return {
    id,
    name,
    enabled,
    subscribed,
    shared,
    premium,
    count,
    checked,
    status,
    remote,
    revision,
    downloadMode: s.downloadMode,
    code: s.code,
  };
}
function nodeInfo(w: Workspace, n: Workspace["nodes"][number]) {
  const {
    feed,
    index,
    name,
    region,
    type,
    premium,
    manual,
    dialer,
    latency,
    hop,
    entryRegion,
  } = n;
  return {
    feed,
    index,
    name,
    region,
    type,
    premium,
    manual,
    dialer,
    latency,
    hop,
    entryRegion,
    revision: w.sources.find((s) => s.id === feed)?.revision,
  };
}
async function verify(request: RequestApi, plan: Plan) {
  const state = await request<Regions>("regions");
  const item = state.regions.find((r) => r.code === plan.code);
  if (!item || item.enabled !== (plan.action === "enable"))
    throw new Failure(8, "VERIFY_FAILED", "地区设置与预期不符，请重新查询");
  const summary = await request<Summary>("subscription/summary?target=clash");
  const group = summary.groups.find((g) => g.name === item.selector);
  const generated = !!group;
  if (generated !== (item.enabled && item.count > 0))
    throw new Failure(
      8,
      "VERIFY_FAILED",
      "生成结果与可用节点不一致，请核对订阅",
      { ...item, generated },
    );
  return {
    ...plan,
    verified: true,
    generated,
    count: item.count,
    group: group ?? null,
    scope: "platform",
    countsScope: "account",
  };
}
async function regionChange(
  { name, value, options }: Input,
  { account, request }: Connection,
) {
  const action = name.split(" ")[1]!;
  const code = value.toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) usage("请输入两位地区代码");
  const { profile, server, id } = account;
  const dir = join(base, "plans");
  const planId = options.confirm;
  if (!planId) {
    const plan = await request<Plan>("admin/regions/preview", "POST", {
      code,
      action,
    });
    if (!plan.changed) return verify(request, plan);
    const state = await request<Regions>("regions");
    const count = state.regions.find((r) => r.code === code)?.count;
    privateDirectory(dir);
    const key = crypto.randomUUID();
    const expires = Date.now() + 600000;
    save(
      join(dir, key + ".json"),
      JSON.stringify({ ...plan, profile, server, id, expires }),
    );
    const warnings = [];
    if (plan.expanded)
      warnings.push(
        "通配将替换为显式列表，未来新增地区需手动启用。请确认此影响。",
      );
    if (plan.unknown.length) warnings.push("保留已有未知地区代码");
    if (!count && action === "enable")
      warnings.push("当前账号暂无符合条件的节点");
    throw new Failure(10, "PREVIEW", "待确认", {
      ...plan,
      profile,
      server,
      id,
      count,
      countsScope: "account",
      expires,
      planId: key,
      warnings,
      nextCommand:
        "sub-egress " +
        name +
        " " +
        code +
        " --profile " +
        profile +
        " --confirm " +
        key,
    });
  }
  if (!/^[a-f0-9-]{36}$/.test(planId)) usage("计划 ID 无效");
  const path = join(dir, planId + ".json");
  const plan = regular(path) ? read<SavedPlan>(path) : null;
  if (
    !plan ||
    plan.expires <= Date.now() ||
    plan.profile !== profile ||
    plan.id !== id ||
    plan.server !== server ||
    plan.code !== code ||
    plan.action !== action
  )
    throw new Failure(7, "INVALID_PLAN", "计划过期或操作不匹配，请重新预览");
  let result: Plan;
  try {
    result = await request<Plan>(
      "admin/regions",
      "PATCH",
      { action, code },
      plan.revision,
    );
  } catch (err) {
    if (!(err instanceof Failure) || err.exit !== 8) throw err;
    try {
      return {
        ...(await verify(request, plan)),
        changed: null,
        recovered: true,
      };
    } catch {
      throw err;
    }
  }
  try {
    return await verify(request, result);
  } catch (err) {
    if (err instanceof Failure && err.exit === 8) throw err;
    throw new Failure(
      8,
      "SAVED_UNVERIFIED",
      "平台已保存，生成结果待核对",
      result,
    );
  }
}
export async function online(input: Input) {
  const { name, options, value } = input;
  if (options.limit) integer(options.limit, 1, 500);
  if (options.offset) integer(options.offset);
  const profile = profileName(options.profile, name === "login");
  if (name === "logout") return logout(profile);
  const connection = await connect(
    profile,
    name === "login" ? options : undefined,
  );
  const { account, request } = connection;
  if (["status", "login", "capabilities"].includes(name)) return account;
  if (!account.operations.includes(name))
    throw new Failure(
      account.protocol ? 4 : 6,
      account.protocol ? "FORBIDDEN" : "UNSUPPORTED",
      "账号或实例未提供此操作",
    );
  switch (name) {
    case "settings list":
      return request("settings");
    case "settings target":
    case "settings interval":
    case "settings registration":
    case "settings sync":
    case "settings ping": {
      const body =
        name === "settings target"
          ? ["clash", "stash", "sing-box", "base64"].includes(value)
            ? { target: value }
            : usage("请使用 clash、stash、sing-box 或 base64")
          : name === "settings interval"
            ? { interval: integer(value, 1, 168) }
            : name === "settings registration"
              ? ["enable", "disable"].includes(value)
                ? { registration: value === "enable" }
                : usage("请使用 enable 或 disable")
              : name === "settings sync"
                ? { syncMinutes: integer(value, 5, 1440) }
                : { pingMinutes: integer(value, 0, 1440) };
      const state = await request<{
        platform: {
          target: string;
          interval: number;
          registration: boolean;
          syncMinutes: number;
          pingMinutes: number;
        };
      }>("admin/settings", "PATCH", body);
      if (name === "settings target" && state.platform.target !== value)
        throw new Failure(8, "VERIFY_FAILED", "默认输出格式与预期不符");
      if (
        name === "settings interval" &&
        state.platform.interval !== Number(value)
      )
        throw new Failure(8, "VERIFY_FAILED", "订阅更新间隔与预期不符");
      if (
        name === "settings registration" &&
        state.platform.registration !== (value === "enable")
      )
        throw new Failure(8, "VERIFY_FAILED", "自助注册开关与预期不符");
      if (
        name === "settings sync" &&
        state.platform.syncMinutes !== Number(value)
      )
        throw new Failure(8, "VERIFY_FAILED", "同步间隔与预期不符");
      if (
        name === "settings ping" &&
        state.platform.pingMinutes !== Number(value)
      )
        throw new Failure(8, "VERIFY_FAILED", "测活间隔与预期不符");
      return state;
    }
    case "providers list":
      return request("providers");
    case "providers enable":
    case "providers disable": {
      const enabled = name.endsWith("enable");
      const state = await request<{
        platform: boolean;
        account: boolean | null;
        effective: boolean;
      }>("admin/providers", "PATCH", { sourceGroups: enabled });
      if (state.platform !== enabled)
        throw new Failure(8, "VERIFY_FAILED", "平台供应商分组与预期不符");
      return state;
    }
    case "relay list":
      return request("relay");
    case "flags list": {
      const state = await request<{
        groupNameFlags: boolean;
        nodeNameFlags: boolean;
      }>("relay");
      return {
        groupNameFlags: state.groupNameFlags,
        nodeNameFlags: state.nodeNameFlags,
        scope: "platform",
      };
    }
    case "relay hops":
    case "relay targets":
    case "relay global":
    case "relay premium":
    case "relay manual":
    case "flags groups":
    case "flags nodes": {
      const body =
        name === "relay hops"
          ? { hops: value }
          : name === "relay targets"
            ? { targets: value }
            : name === "relay premium"
              ? ["enable", "disable"].includes(value)
                ? { relayPremium: value === "enable" }
                : usage("请使用 enable 或 disable")
            : name === "relay manual"
              ? ["enable", "disable"].includes(value)
                ? { relayManual: value === "enable" }
                : usage("请使用 enable 或 disable")
              : name === "flags groups"
                ? ["enable", "disable"].includes(value)
                  ? { groupNameFlags: value === "enable" }
                  : usage("请使用 enable 或 disable")
                : name === "flags nodes"
                  ? ["enable", "disable"].includes(value)
                    ? { nodeNameFlags: value === "enable" }
                    : usage("请使用 enable 或 disable")
                  : ["enable", "disable"].includes(value)
                    ? { dynamicGlobal: value === "enable" }
                    : usage("请使用 enable 或 disable");
      const state = await request<{
        hops: string;
        targets: string;
        dynamicGlobal: boolean;
        relayPremium: boolean;
        groupNameFlags: boolean;
        nodeNameFlags: boolean;
        relayManual: boolean;
      }>("admin/relay", "PATCH", body);
      const normalize = (raw: string) =>
        [
          ...new Set(
            raw
              .toUpperCase()
              .split(/[,\s，]+/)
              .filter(Boolean),
          ),
        ].join(",");
      if (name === "relay hops" && state.hops !== normalize(value))
        throw new Failure(8, "VERIFY_FAILED", "跳板大区与预期不符");
      if (name === "relay targets" && state.targets !== normalize(value))
        throw new Failure(8, "VERIFY_FAILED", "目标大区与预期不符");
      if (
        name === "relay global" &&
        state.dynamicGlobal !== (value === "enable")
      )
        throw new Failure(8, "VERIFY_FAILED", "动态全局开关与预期不符");
      if (
        name === "relay premium" &&
        state.relayPremium !== (value === "enable")
      )
        throw new Failure(8, "VERIFY_FAILED", "精选高级跳板组开关与预期不符");
      if (
        name === "flags groups" &&
        state.groupNameFlags !== (value === "enable")
      )
        throw new Failure(8, "VERIFY_FAILED", "策略组国旗开关与预期不符");
      if (
        name === "flags nodes" &&
        state.nodeNameFlags !== (value === "enable")
      )
        throw new Failure(8, "VERIFY_FAILED", "节点国旗开关与预期不符");
      if (
        name === "relay manual" &&
        state.relayManual !== (value === "enable")
      )
        throw new Failure(8, "VERIFY_FAILED", "目标跳板组手工选择开关与预期不符");
      return state;
    }
    case "relay account": {
      if (!["manual", "auto", "inherit"].includes(value))
        usage("请使用 manual、auto 或 inherit");
      const relayManual = value === "inherit" ? null : value === "manual";
      const state = await request<{
        account: boolean | null;
        effective: boolean;
      }>("relay", "PATCH", { relayManual });
      if (state.account !== relayManual)
        throw new Failure(8, "VERIFY_FAILED", "账号目标跳板组选择方式与预期不符");
      return state;
    }
    case "providers account": {
      if (!["enable", "disable", "inherit"].includes(value))
        usage("请使用 enable、disable 或 inherit");
      const sourceGroups =
        value === "inherit" ? null : value === "enable";
      const state = await request<{
        platform: boolean;
        account: boolean | null;
        effective: boolean;
      }>("providers", "PATCH", { sourceGroups });
      if (state.account !== sourceGroups)
        throw new Failure(8, "VERIFY_FAILED", "账号供应商分组与预期不符");
      return state;
    }
    case "regions list":
      return request<Regions>("regions");
    case "regions enable":
    case "regions disable":
      return regionChange(input, connection);
    case "subscription inspect": {
      const target = options.target ?? "clash";
      const { groups, ...info } = await request<Summary>(
        "subscription/summary?target=" + encodeURIComponent(target),
      );
      return { ...info, ...paginate(groups, options) };
    }
    case "rules check": {
      const domain = domainToASCII(value);
      if (
        !isIP(value) &&
        (!domain || !/^[\p{L}\p{N}.-]+$/u.test(value) || !domain.includes("."))
      )
        usage("请仅提供域名或 IP");
      const { targetGroup, category, matchedRule, source, effectiveNote } =
        await request<Record<string, string>>(
          "routing/check?query=" + encodeURIComponent(value),
        );
      return {
        prediction: true,
        targetGroup,
        category,
        matchedRule,
        source,
        effectiveNote,
      };
    }
    case "rules list":
      return paginate(
        (await request<{ lines: string[] }>("routing")).lines,
        options,
      );
  }
  if (name === "sources history")
    return readHistory(request, integer(value, 1), options);
  const w = await request<Workspace>("workspace");
  if (name === "groups list")
    return paginate(
      w.settings.groups.map(({ name, enabled, default_target }) => ({
        name,
        enabled,
        default_target,
      })),
      options,
    );
  if (name === "sources list")
    return paginate(w.sources.map(sourceInfo), options);
  if (
    name === "sources set-mode" ||
    name === "sources set-code" ||
    name === "sources show" ||
    name === "sources refresh" ||
    name === "sources probe"
  ) {
    const id = integer(value, 1);
    const s = w.sources.find((x) => x.id === id);
    if (!s) usage("找不到指定来源");
    if (name === "sources set-code") {
      const code = (input.mode ?? "").trim().toUpperCase();
      if (!/^[A-Z0-9]{1,8}$/.test(code))
        usage("来源编码须为 1 到 8 位大写字母或数字");
      if (s.code === code) return { ...sourceInfo(s), changed: false };
      await request("sources/" + id, "PUT", {
        code,
        revision: s.revision,
      });
      const latest = (
        await request<Workspace>("workspace").catch(() => null)
      )?.sources.find((x) => x.id === id);
      if (!latest || latest.code !== code || latest.revision <= s.revision)
        throw new Failure(8, "UNCERTAIN", "请重新查询来源编码");
      return { ...sourceInfo(latest), changed: true };
    }
    if (name === "sources set-mode") {
      const mode = downloadMode.safeParse(input.mode);
      if (!mode.success)
        usage("请指定 direct-first、proxy-first、proxy-only 或 direct-only");
      if (!s.remote) usage("仅远程来源支持下载策略");
      if (s.downloadMode === mode.data)
        return { ...sourceInfo(s), changed: false };
      await request("sources/" + id, "PUT", {
        downloadMode: mode.data,
        revision: s.revision,
      });
      const latest = (
        await request<Workspace>("workspace").catch(() => null)
      )?.sources.find((x) => x.id === id);
      if (
        !latest ||
        latest.downloadMode !== mode.data ||
        latest.revision <= s.revision
      )
        throw new Failure(8, "UNCERTAIN", "请重新查询来源下载策略");
      return { ...sourceInfo(latest), changed: true };
    }
    const modern = account.operations.includes("sources history");
    if (name === "sources show") {
      const details = modern
        ? await readHistory(request, id, { limit: "1" }).catch((e) => {
            if (e instanceof Failure && e.code === "FORBIDDEN") return null;
            throw e;
          })
        : null;
      return {
        ...sourceInfo(s),
        formats: s.formats,
        linkCount: s.formats?.length,
        quota: s.quota ?? null,
        quotaCached: s.status === "error",
        ...(options.human
          ? {
              usage: humanQuota(s.quota),
              summary: explain(details?.items[0]?.attempts ?? []),
            }
          : {}),
        diagnosticsAvailable: !!details,
        lastSuccess: details?.lastSuccess ?? null,
        latest: details?.items[0] ?? null,
      };
    }
    if (!s.remote) usage("来源不支持远程刷新");
    if (name === "sources probe") {
      const result = await probe(request, s);
      return options.human
        ? {
            ...result,
            usage: humanQuota(result.quota),
            summary: explain(result.attempts),
          }
        : result;
    }
    const { current, record } = await refreshSource(
      request,
      s,
      modern,
      profile,
    );
    return { ...sourceInfo(current), record };
  }
  if (name === "nodes list")
    return paginate(
      w.nodes
        .filter(
          (n) => !options.region || n.region === options.region.toUpperCase(),
        )
        .map((n) => nodeInfo(w, n)),
      options,
    );
  if (name === "nodes ping") {
    const feed = integer(options.feed, 1),
      index = integer(options.index);
    const n = w.nodes.find((n) => n.feed === feed && n.index === index);
    if (!n) usage("找不到指定节点");
    const { revision } = nodeInfo(w, n);
    if (
      revision === undefined ||
      (options.revision !== undefined && integer(options.revision) !== revision)
    )
      throw new Failure(7, "STALE_NODE", "请重新选择节点");
    await request("ping", "POST", { nodes: [{ feed, index, revision }] });
    const after = await request<Workspace>("workspace").catch(() => null);
    const found = after?.nodes.find(
      (n) => n.feed === feed && n.index === index,
    );
    if (
      !after ||
      !found ||
      !found.latency ||
      nodeInfo(after, found).revision !== revision
    )
      throw new Failure(8, "UNVERIFIED", "测活后请重新核对节点");
    return nodeInfo(after, found);
  }
  usage("未知操作");
}
