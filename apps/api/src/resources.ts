import { z } from "zod";
import {
  newSource,
  sourceFormat,
  sourceLink,
  sourceLinks,
  toggle,
} from "@egress/contracts";
import {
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
  try {
    const result = await loader(source.urls);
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
    const changed =
      JSON.stringify(source.proxies) !== JSON.stringify(result.proxies);
    const rows = await changeFeed(db, source, {
      ...result,
      latency: changed ? {} : undefined,
      revision: source.revision + 1,
    });
    return !!rows.length;
  } catch {
    await changeFeed(db, source, { status: "error", checked: new Date() });
    return false;
  }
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
export function scheduler(db: DB) {
  let running: Promise<void> | undefined,
    lastPing = Date.now();
  async function tick() {
    try {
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
        if (due) await ping(db, source);
      }
      if (due) lastPing = Date.now();
    } catch {
      console.warn("后台任务失败，下一周期重试");
    }
  }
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
  app.post("/api/sources/probe", async (context) => {
    const input = z
      .strictObject({
        links: linkEdits,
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
    try {
      const data = await load(resolved.data);
      return context.json({
        count: data.proxies.length,
        quota: data.quota,
        types: [...new Set(data.proxies.map((item) => item.type))],
      });
    } catch (error) {
      return context.text(sourceFailure(error), 400);
    }
  });
  app.post("/api/sources", async (context) => {
    const parsed = newSource.strict().safeParse(await body(context));
    if (!parsed.success) return context.text("订阅源格式错误", 400);
    const me = context.get("account"),
      { name, premium, shared, links, grants } = parsed.data;
    if (shared && me.role !== "admin") return context.text("无权限", 403);
    let data;
    try {
      data = await load(links);
    } catch (error) {
      return context.text(sourceFailure(error), 400);
    }
    await addFeed(db, {
      name,
      premium,
      owner: shared ? null : me.id,
      grants: shared ? grants : null,
      ...data,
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
      if (await refresh(db, source)) refreshed++;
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
      return (await refresh(db, source))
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
      if ((links || revision !== undefined) && revision !== source.revision)
        return context.text("订阅源已更新，请刷新", 409);
      changes = { ...fields, grants: source.owner === null ? grants : null };
      if (links) {
        const resolved = resolveLinks(links, source);
        if (!resolved.success)
          return context.text("链接无效或重复，请检查所选格式", 400);
        try {
          Object.assign(changes, await load(resolved.data), { latency: {} });
        } catch {
          return context.text("配置无效，已保留原有节点", 400);
        }
      }
    }
    const rows = await changeFeed(db, source, {
      ...changes,
      revision: source.revision + 1,
    });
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
