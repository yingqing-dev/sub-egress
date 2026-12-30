import {
  syncHistory,
  syncRecord,
  probeResult,
  type SyncAttempt,
  type SyncRecord,
  type Workspace,
} from "@egress/contracts";
import type { RequestApi } from "./client";
import { Failure, integer, usage } from "./commands";
type Source = Workspace["sources"][number];
export function humanQuota(q: Source["quota"]) {
  const gib = (n: number) => (n / 2 ** 30).toFixed(2) + " GiB";
  const date = q?.expire ? new Date(q.expire * 1000) : null;
  return {
    used: q ? gib(q.used) : "未知",
    total: q?.total ? gib(q.total) : "未知",
    expires:
      date && Number.isFinite(+date)
        ? date.toLocaleString("zh-CN", { timeZoneName: "short" }) +
          "（剩余 " +
          Math.ceil((+date - Date.now()) / 86400000) +
          " 天）"
        : "未知",
  };
}
export async function readHistory(
  request: RequestApi,
  id: number,
  options: Record<string, string>,
) {
  const query = new URLSearchParams({
    limit: String(integer(options.limit ?? "10", 1, 30)),
    offset: String(integer(options.offset ?? "0")),
  });
  const key = options["request-id"];
  if (key !== undefined) {
    if (!syncRecord.shape.requestId.safeParse(key).success)
      usage("request-id 必须是 UUID");
    query.set("requestId", key);
  }
  return syncHistory.parse(
    await request("sources/" + id + "/diagnostics?" + query),
  );
}
export async function probe(request: RequestApi, s: Source) {
  return probeResult.parse(
    await request("sources/probe?diagnostics=1", "POST", {
      id: s.id,
      revision: s.revision,
      links: s.formats.map((format, index) => ({ index, format })),
    }),
  );
}
export async function refreshSource(
  request: RequestApi,
  s: Source,
  modern: boolean,
  profile: string,
  delays = [2000, 6000, 17000],
) {
  const key = crypto.randomUUID();
  const command =
    "sub-egress sources " +
    (modern ? "history " + s.id + " --request-id " + key : "show " + s.id) +
    " --profile " +
    profile;
  let record: SyncRecord | undefined,
    accepted = false,
    observed: number | undefined;
  try {
    const result = await request<{ ok?: boolean; record?: unknown }>(
      "sources/" + s.id + (modern ? "?requestId=" + key : ""),
      "POST",
    );
    if (modern) record = syncRecord.safeParse(result.record).data;
    else accepted = result.ok === true;
  } catch (e) {
    if (
      !(e instanceof Failure) ||
      !/^(UNCERTAIN|BAD_RESPONSE|HTTP_5\d\d)$/.test(e.code)
    )
      throw e;
  }
  for (const delay of [0, ...delays]) {
    if (delay) await Bun.sleep(delay);
    if (
      modern &&
      (!record || record.requestId !== key || record.status === "running")
    ) {
      record = (
        await readHistory(request, s.id, { "request-id": key }).catch(
          () => null,
        )
      )?.items.find((r) => r.requestId === key);
    }
    if (record?.status === "conflict")
      throw new Failure(
        7,
        "REVISION_CONFLICT",
        "来源已更新，未覆盖新配置",
        record,
      );
    if (record?.status === "failed")
      throw new Failure(7, "SYNC_FAILED", "刷新失败，已保留原有节点", record);
    if (record?.status === "unknown") break;
    if (modern && record?.status !== "success") continue;
    const current = (
      await request<Workspace>("workspace").catch(() => null)
    )?.sources.find((x) => x.id === s.id);
    if (current && current.revision > s.revision) {
      observed = current.revision;
      if (accepted || record?.status === "success") return { current, record };
      break;
    }
  }
  throw new Failure(
    8,
    "UNCERTAIN",
    observed
      ? "已观察到新版本，无法确认本次请求归属"
      : "未确认刷新结果，请查询记录，勿重复提交",
    { requestId: modern ? key : undefined, observed, nextCommand: command },
  );
}

export function explain(attempts: SyncAttempt[]) {
  const route = { direct: "直连", proxy: "备用代理", local: "本地" };
  const reason: Record<SyncAttempt["code"], string> = {
    OK: "成功",
    DNS_FAILED: "域名解析失败，请检查 DNS",
    ADDRESS_BLOCKED: "地址不符合下载限制",
    TIMEOUT: "请求超时，请检查出口连通性",
    CONNECT_FAILED: "连接失败，请检查网络和端口",
    TLS_FAILED: "TLS 验证失败，请检查证书",
    HTTP_STATUS: "上游返回 HTTP 状态",
    BODY_TOO_LARGE: "响应超过 4 MiB",
    BODY_FAILED: "响应读取失败",
    INVALID_PROXY: "请检查 SUBSCRIPTION_SYNC_PROXY 的地址和变量展开",
    PARSE_FAILED: "解析失败，请检查订阅格式",
    NO_USABLE_NODES: "没有可用节点",
    SAVE_FAILED: "保存失败，请检查存储服务",
    UNKNOWN: "未知错误",
  };
  return attempts.map((a) =>
    [
      a.stage === "save" ? "保存" : "链接 " + (a.linkIndex + 1),
      route[a.route],
      a.stage === "parse" ? "解析" : "",
      reason[a.code],
      a.httpStatus,
      a.durationMs + " ms",
    ]
      .filter(Boolean)
      .join(" "),
  );
}
