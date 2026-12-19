import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { newSource, toggle } from "@egress/contracts";
import { feeds, globals, visible, type DB } from "@egress/database";
import { body, type Service } from "./auth";
import { load, measure } from "./network";

type Feed = typeof feeds.$inferSelect;
const unchanged = (source: Feed) =>
  and(
    eq(feeds.id, source.id),
    eq(feeds.revision, source.revision),
    isNull(feeds.removed),
  );
export async function refresh(db: DB, source: Feed, loader = load) {
  try {
    const result = await loader(source.urls.join("\n"));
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
    const rows = await db
      .update(feeds)
      .set({
        ...result,
        latency: changed ? {} : undefined,
        revision: source.revision + 1,
      })
      .where(unchanged(source))
      .returning();
    return !!rows.length;
  } catch {
    await db
      .update(feeds)
      .set({ status: "error", checked: new Date() })
      .where(unchanged(source));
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
  await db
    .update(feeds)
    .set({
      latency: sql`${feeds.latency} || ${JSON.stringify(results)}::text::jsonb`,
    })
    .where(unchanged(source));
  return results;
}
export function scheduler(db: DB) {
  let running = false,
    lastPing = Date.now();
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const [global] = await db.select().from(globals);
      const sync = global?.value.syncMinutes ?? 60,
        interval = global?.value.pingMinutes;
      const due = interval && Date.now() - lastPing >= interval * 60000;
      const sources = await db
        .select()
        .from(feeds)
        .where(and(isNull(feeds.removed), eq(feeds.enabled, true)));
      for (const source of sources) {
        if (
          source.urls.length &&
          Date.now() - (source.checked?.getTime() ?? 0) >= sync * 60000
        )
          await refresh(db, source);
        if (due) await ping(db, source);
      }
      if (due) lastPing = Date.now();
    } catch {
      console.warn("后台任务失败，下一周期重试");
    } finally {
      running = false;
    }
  }, 60000);
  timer.unref();
  return () => clearInterval(timer);
}
export function resources(app: Service, db: DB) {
  app.post("/api/sources/probe", async (context) => {
    const input = newSource
      .pick({ content: true })
      .safeParse(await body(context));
    if (!input.success) return context.text("需要填写订阅内容", 400);
    try {
      const data = await load(input.data.content);
      return context.json({
        count: data.proxies.length,
        quota: data.quota,
        types: [...new Set(data.proxies.map((item) => item.type))],
      });
    } catch {
      return context.text("无法读取订阅，请检查 HTTPS 地址或配置内容", 400);
    }
  });
  app.post("/api/sources", async (context) => {
    const parsed = newSource.safeParse(await body(context));
    if (!parsed.success) return context.text("订阅源格式错误", 400);
    const me = context.get("account"),
      { name, premium, shared, content, grants } = parsed.data;
    if (shared && me.role !== "admin") return context.text("无权限", 403);
    let data;
    try {
      data = await load(content);
    } catch {
      return context.text("订阅解析失败", 400);
    }
    await db.insert(feeds).values({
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
    const rows = await db
      .update(feeds)
      .set({ disabled, revision: source.revision + 1 })
      .where(unchanged(source))
      .returning();
    return rows.length
      ? context.json({ ok: true })
      : context.text("订阅源已更新，请刷新", 409);
  });
  app.post("/api/sources/refresh-all", async (context) => {
    const me = context.get("account");
    const sources = (await visible(db, me.id, true)).filter(
      (source) =>
        source.enabled &&
        source.urls.length > 0 &&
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
    const [source] = await db
      .select()
      .from(feeds)
      .where(and(eq(feeds.id, id), isNull(feeds.removed)));
    if (
      !source ||
      (source.owner === null ? me.role !== "admin" : me.id !== source.owner)
    )
      return context.text("无权限", 403);
    if (context.req.method === "POST") {
      if (!source.urls.length)
        return context.text("此订阅源不支持远程刷新", 400);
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
        .partial()
        .safeParse(await body(context));
      if (!input.success) return context.text("设置格式错误", 400);
      const { content, grants, ...fields } = input.data;
      changes = { ...fields, grants: source.owner === null ? grants : null };
      if (content) {
        try {
          Object.assign(changes, await load(content), { latency: {} });
        } catch {
          return context.text("配置无效，已保留原有节点", 400);
        }
      }
    }
    const rows = await db
      .update(feeds)
      .set({ ...changes, revision: source.revision + 1 })
      .where(unchanged(source))
      .returning();
    return rows.length
      ? context.json({ ok: true })
      : context.text("订阅源已更新，请刷新", 409);
  });
  app.post("/api/ping", async (context) => {
    const input = z
      .union([
        z
          .object({
            feed: z.number().int(),
            index: z.number().int().nonnegative(),
          })
          .partial(),
        z.object({
          nodes: z
            .array(
              z.object({
                feed: z.number().int(),
                index: z.number().int().nonnegative(),
              }),
            )
            .min(1)
            .max(5000),
        }),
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
