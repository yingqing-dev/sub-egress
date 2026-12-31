import { z } from "zod";
import {
  type SyncAttempt,
  type SyncRecord,
  newSource,
  normalizeSourceCode,
  downloadMode,
  sourceFormat,
  sourceLink,
  sourceLinks,
  toggle,
} from "@egress/contracts";
import {
  beginSync,
  finishSync,
  history,
  clearHistory,
  pruneSync,
  addFeed,
  changeFeed,
  currentFeeds,
  platformRows,
  visible,
  type DB,
  type Feed,
} from "@egress/database";
import { body, type Service } from "./auth";
import { load, measure } from "./network";
import {
  inspectHops,
  needsHopInspect,
  reuseHop,
  type HopLocator,
} from "./hop";

const isRemote = (source: Feed) =>
  source.urls.some((link) => link.format !== "socks5");
// 旧地址只按版本和位置引用，避免令牌回传。Reference saved links without returning secrets.
const linkEdits = z
  .array(
    z.union([
      sourceLink.strict(),
      z.strictObject({
        index: z.number().int().nonnegative(),
        format: sourceFormat,
      }),
    ]),
  )
  .min(1)
  .max(8);
function resolveLinks(links: z.infer<typeof linkEdits>, source?: Feed) {
  return sourceLinks.safeParse(
    links.map((link) =>
      "index" in link
        ? { format: link.format, url: source?.urls[link.index]?.url }
        : link,
    ),
  );
}
export async function refresh(db: DB, source: Feed, loader = load) {
  return (
    (
      await executeRefresh(
        db,
        source,
        0,
        "scheduled",
        crypto.randomUUID(),
        loader,
      )
    )?.status === "success"
  );
}
export async function executeRefresh(
  db: DB,
  source: Feed,
  actor: number,
  trigger: SyncRecord["trigger"],
  requestId: string,
  loader = load,
  locator?: HopLocator,
) {
  const r: SyncRecord = {
    requestId,
    trigger,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    before: source.revision,
    after: null,
    count: source.proxies.length,
    status: "running",
    attempts: [],
  };
  if (!(await beginSync(db, source.id, actor, r)))
    return (await history(db, source.id, actor, requestId)).items[0];
  let saving = false;
  try {
    const result = await loader(
      source.urls,
      undefined,
      r.attempts,
      source.downloadMode,
    );
    const previous = new Map(
      source.proxies.map((proxy) => [
        JSON.stringify([proxy.type, proxy.original_name ?? proxy.name]),
        proxy,
      ]),
    );
    for (const proxy of result.proxies) {
      const key = JSON.stringify([proxy.type, proxy.name]);
      const prior = previous.get(key);
      if (!prior?.original_name) continue;
      previous.delete(key);
      Object.assign(proxy, {
        original_name: proxy.name,
        name: prior.name,
        country_code: prior.country_code,
        legacy_order: prior.legacy_order,
      });
    }
    result.proxies = reuseHop(
      await inspectHops(result.proxies, locator),
      source.proxies,
    );
    const changed =
      JSON.stringify(source.proxies) !== JSON.stringify(result.proxies);
    saving = true;
    r.status = "success";
    r.after = source.revision + 1;
    r.count = result.proxies.length;
    await finishSync(db, source, actor, r, {
      ...result,
      latency: changed ? {} : undefined,
      revision: source.revision + 1,
    });
  } catch {
    r.status = "failed";
    r.after = source.revision;
    r.count = source.proxies.length;
    if (saving || !r.attempts.length)
      r.attempts.push({
        stage: saving ? "save" : "unknown",
        code: saving ? "SAVE_FAILED" : "UNKNOWN",
        linkIndex: 0,
        redirectIndex: 0,
        route: "local",
        durationMs: 0,
      });
    try {
      await finishSync(db, source, actor, r, {
        status: "error",
        checked: new Date(),
      });
    } catch {
      console.warn("订阅刷新结果保存失败");
      throw Error("SAVE_FAILED");
    }
  }
  return r;
}
export async function ping(
  db: DB,
  source: Feed,
  index?: number | number[],
  probe = measure,
) {
  const list = source.proxies
    .map((proxy, position) => ({ proxy, position }))
    .filter(
      (item) =>
        index === undefined ||
        (Array.isArray(index)
          ? index.includes(item.position)
          : item.position === index),
    );
  const results: Record<string, string> = {};
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(8, list.length) }, async () => {
      while (cursor < list.length) {
        const item = list[cursor++]!;
        results[item.position] = await probe(item.proxy);
      }
    }),
  );
  await changeFeed(db, source, {}, results);
  return results;
}
export async function inspectFeed(
  db: DB,
  source: Feed,
  locator?: HopLocator,
) {
  const proxies = reuseHop(
    await inspectHops(source.proxies, locator),
    source.proxies,
  );
  if (JSON.stringify(proxies) === JSON.stringify(source.proxies)) return false;
  const rows = await changeFeed(db, source, {
    proxies,
    revision: source.revision + 1,
  });
  return rows.length > 0;
}
export function scheduler(db: DB) {
  let running: Promise<void> | undefined,
    lastPing = Date.now();
  async function tick() {
    try {
      await pruneSync(db);
      const [global] = await platformRows(db);
      const sync = global?.value.syncMinutes ?? 60,
        interval = global?.value.pingMinutes;
      const due = interval && Date.now() - lastPing >= interval * 60000;
      const sources = await currentFeeds(db);
      for (const source of sources) {
        if (
          isRemote(source) &&
          Date.now() - (source.checked?.getTime() ?? 0) >= sync * 60000
        )
          await refresh(db, source);
        else if (needsHopInspect(source.proxies))
          await inspectFeed(db, source);
        if (due) await ping(db, source);
      }
      if (due) lastPing = Date.now();
    } catch {
      console.warn("后台任务失败，下一周期重试");
    }
  }
  void (async () => {
    try {
      for (const source of await currentFeeds(db))
        if (needsHopInspect(source.proxies)) await inspectFeed(db, source);
    } catch {
      console.warn("入口探测失败，下一周期重试");
    }
  })();
  const timer = setInterval(() => {
    running ??= tick().finally(() => {
      running = undefined;
    });
  }, 60000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
  };
}
function sourceFailure(error: unknown) {
  if (
    error instanceof Error &&
    (error.name === "TimeoutError" ||
      ("code" in error && error.code === "ETIMEDOUT"))
  )
    return "下载超时，请检查网络后重试";
  if (
    (error instanceof Error && error.message === "NO_USABLE_NODES") ||
    (error instanceof z.ZodError &&
      error.issues.some(
        (issue) => issue.code === "too_small" && !issue.path.length,
      ))
  )
    return "未找到可用节点，请检查来源内容";
  return "无法读取订阅，请检查链接和所选格式";
}
export function resources(app: Service, db: DB) {
  const windows = new Map<number, { until: number; count: number }>();
  function limited(id: number) {
    const now = Date.now();
    for (const [key, value] of windows)
      if (value.until <= now) windows.delete(key);
    const window = windows.get(id) ?? { until: now + 60000, count: 0 };
    windows.set(id, window);
    return ++window.count > 60;
  }
  app.get("/api/sources/:id/diagnostics", async (c) => {
    const me = c.get("account"),
      id = Number(c.req.param("id"));
    const query = z
      .object({
        requestId: z.string().uuid().optional(),
        limit: z.coerce.number().int().min(1).max(30).default(10),
        offset: z.coerce.number().int().nonnegative().default(0),
      })
      .safeParse(c.req.query());
    if (!query.success || !Number.isSafeInteger(id) || id <= 0)
      return c.text("参数错误", 400);
    if (limited(me.id)) return c.text("请求过于频繁", 429);
    const [source] = await currentFeeds(db, id);
    if (
      !source ||
      (source.owner === null ? me.role !== "admin" : source.owner !== me.id)
    )
      return c.text("无权限", 403);
    const { requestId, limit, offset } = query.data;
    return c.json(await history(db, id, me.id, requestId, limit, offset));
  });
  app.post("/api/sources/probe", async (context) => {
    if (limited(context.get("account").id))
      return context.text("请求过于频繁", 429);
    const input = z
      .strictObject({
        links: linkEdits,
        downloadMode: downloadMode.optional(),
        id: z.number().int().positive().optional(),
        revision: z.number().int().optional(),
      })
      .safeParse(await body(context));
    if (!input.success) return context.text("请填写有效的订阅链接", 400);
    const { id, revision, links } = input.data;
    let source: Feed | undefined;
    if (id) {
      const me = context.get("account");
      [source] = await currentFeeds(db, id);
      if (
        !source ||
        (source.owner === null ? me.role !== "admin" : source.owner !== me.id)
      )
        return context.text("无权限", 403);
      if (source.revision !== revision)
        return context.text("订阅源已更新，请刷新", 409);
    }
    const resolved = resolveLinks(links, source);
    if (!resolved.success)
      return context.text("链接无效或重复，请检查所选格式", 400);
    const attempts: SyncAttempt[] = [],
      start = Date.now(),
      detail = context.req.query("diagnostics") === "1";
    try {
      const data = await load(
        resolved.data,
        undefined,
        attempts,
        input.data.downloadMode ?? source?.downloadMode,
      );
      return context.json({
        ...(detail ? { attempts, durationMs: Date.now() - start } : {}),
        count: data.proxies.length,
        quota: data.quota,
        types: [...new Set(data.proxies.map((item) => item.type))],
      });
    } catch (error) {
      if (detail)
        return context.json(
          { code: "PROBE_FAILED", attempts, durationMs: Date.now() - start },
          400,
        );
      return context.text(sourceFailure(error), 400);
    }
  });
  app.post("/api/sources", async (context) => {
    const parsed = newSource.strict().safeParse(await body(context));
    if (!parsed.success) return context.text("订阅源格式错误", 400);
    const me = context.get("account"),
      { name, premium, shared, links, grants, code } = parsed.data;
    if (shared && me.role !== "admin") return context.text("无权限", 403);
    let data;
    try {
      data = await load(links, undefined, [], parsed.data.downloadMode);
    } catch (error) {
      return context.text(sourceFailure(error), 400);
    }
    await addFeed(db, {
      name,
      code: normalizeSourceCode(code, name),
      premium,
      downloadMode: parsed.data.downloadMode,
      owner: shared ? null : me.id,
      grants: shared ? grants : null,
      ...data,
      proxies: await inspectHops(data.proxies),
    });
    return context.json({ ok: true });
  });
  app.put("/api/shared/:id", async (context) => {
    const me = context.get("account"),
      id = Number(context.req.param("id"));
    const input = toggle.safeParse(await body(context));
    if (!input.success) return context.text("参数错误", 400);
    const source = (await visible(db, me.id, true)).find(
      (entry) => entry.id === id && entry.owner === null,
    );
    if (!source) return context.text("无权限", 403);
    const disabled = source.disabled.filter((value) => value !== me.id);
    if (!input.data.enabled) disabled.push(me.id);
    const rows = await changeFeed(db, source, {
      disabled,
      revision: source.revision + 1,
    });
    return rows.length
      ? context.json({ ok: true })
      : context.text("订阅源已更新，请刷新", 409);
  });
  app.post("/api/sources/refresh-all", async (context) => {
    const me = context.get("account");
    const sources = (await visible(db, me.id, true)).filter(
      (source) =>
        source.enabled &&
        isRemote(source) &&
        (source.owner === me.id ||
          (source.owner === null && me.role === "admin")),
    );
    let refreshed = 0,
      failed = 0;
    for (const source of sources)
      if (
        (await executeRefresh(db, source, me.id, "batch", crypto.randomUUID()))
          ?.status === "success"
      )
        refreshed++;
      else failed++;
    return context.json({
      ok: failed === 0,
      refreshed,
      failed,
    });
  });
  app.on(["PUT", "DELETE", "POST"], "/api/sources/:id", async (context) => {
    const me = context.get("account"),
      id = Number(context.req.param("id"));
    const [source] = await currentFeeds(db, id);
    if (
      !source ||
      (source.owner === null ? me.role !== "admin" : me.id !== source.owner)
    )
      return context.text("无权限", 403);
    if (context.req.method === "POST") {
      if (!isRemote(source)) return context.text("此订阅源不支持远程刷新", 400);
      const key = context.req.query("requestId");
      if (key !== undefined && !z.string().uuid().safeParse(key).success)
        return context.text("参数错误", 400);
      const result = await executeRefresh(
        db,
        source,
        me.id,
        "manual",
        key ?? crypto.randomUUID(),
      );
      if (key && result) return context.json({ record: result });
      return result?.status === "success"
        ? context.json({ ok: true })
        : context.text("刷新失败，已保留原有节点", 409);
    }
    let changes: Partial<Feed> = {};
    if (context.req.method === "DELETE")
      changes = { removed: new Date(), enabled: false };
    else {
      const input = newSource
        .omit({ shared: true })
        .merge(toggle)
        .extend({ links: linkEdits, revision: z.number().int() })
        .partial()
        .strict()
        .safeParse(await body(context));
      if (!input.success) return context.text("设置格式错误", 400);
      const { links, revision, grants, ...fields } = input.data;
      if (
        (links || fields.downloadMode || revision !== undefined) &&
        revision !== source.revision
      )
        return context.text("订阅源已更新，请刷新", 409);
      changes = {
        ...fields,
        grants: source.owner === null ? grants : null,
        ...(fields.code !== undefined
          ? {
              code: normalizeSourceCode(
                fields.code,
                fields.name ?? source.name,
              ),
            }
          : {}),
      };
      if (links) {
        const resolved = resolveLinks(links, source);
        if (!resolved.success)
          return context.text("链接无效或重复，请检查所选格式", 400);
        try {
          const loaded = await load(
            resolved.data,
            undefined,
            [],
            fields.downloadMode ?? source.downloadMode,
          );
          Object.assign(changes, loaded, {
            proxies: await inspectHops(loaded.proxies),
            latency: {},
          });
        } catch {
          return context.text("配置无效，已保留原有节点", 400);
        }
      }
    }
    const rows = await changeFeed(db, source, {
      ...changes,
      revision: source.revision + 1,
    });
    if (rows.length && changes.removed) await clearHistory(db, id);
    return rows.length
      ? context.json({ ok: true })
      : context.text("订阅源已更新，请刷新", 409);
  });
  app.post("/api/ping", async (context) => {
    const input = z
      .union([
        z.object({
          nodes: z
            .array(
              z.object({
                feed: z.number().int(),
                index: z.number().int().nonnegative(),
                revision: z.number().int().optional(),
              }),
            )
            .min(1)
            .max(5000),
        }),
        z
          .object({
            feed: z.number().int(),
            index: z.number().int().nonnegative(),
          })
          .partial()
          .strict()
          .refine((v) => v.index === undefined || v.feed !== undefined),
      ])
      .safeParse(await body(context));
    if (!input.success) return context.text("参数错误", 400);
    const requested =
      "nodes" in input.data
        ? input.data.nodes
        : [
            {
              feed: input.data.feed,
              index: input.data.index,
            },
          ];
    const sources = (await visible(db, context.get("account").id)).filter(
      (source) =>
        source.enabled &&
        requested.some(
          (item) => item.feed === undefined || item.feed === source.id,
        ),
    );
    if (!sources.length) return context.text("无可用节点", 404);
    if (
      "nodes" in input.data &&
      input.data.nodes.some((item) => {
        const source = sources.find((s) => s.id === item.feed);
        return (
          !source ||
          !source.proxies[item.index] ||
          (item.revision !== undefined && source.revision !== item.revision)
        );
      })
    )
      return context.text("节点列表已变更，请重新选择", 409);
    for (const source of sources) {
      const selection = requested
        .filter((item) => item.feed === source.id)
        .map((item) => item.index)
        .filter((index): index is number => index !== undefined);
      const all = requested.some(
        (item) => item.feed === undefined && item.index === undefined,
      );
      await ping(
        db,
        source,
        all || (!selection.length && !("nodes" in input.data))
          ? undefined
          : selection,
      );
    }
    return context.json({ ok: true });
  });
}
