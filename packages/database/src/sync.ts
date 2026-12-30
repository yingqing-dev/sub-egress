import { sql, type SQL } from "drizzle-orm";
import type { SyncRecord } from "@egress/contracts";
import type { DB, Feed } from "./index";
import { feeds } from "./index";
import * as lite from "./sqlite";

async function rows(db: DB, q: SQL) {
  return "sqlite" in db
    ? db.all<{ payload: string }>(q)
    : (Array.from(await db.execute(q)) as { payload: string }[]);
}
function trim(id: number) {
  return sql`DELETE FROM feed_sync WHERE feed_id=${id} AND finished IS NOT NULL AND (actor,request_id) NOT IN (SELECT actor,request_id FROM feed_sync WHERE feed_id=${id} AND finished IS NOT NULL ORDER BY started DESC,request_id DESC LIMIT 30)`;
}
export async function pruneSync(db: DB, now = Date.now()) {
  const expiry = new Date(now - 30 * 86400000).toISOString();
  const stale = new Date(now - 20 * 60000).toISOString();
  await rows(
    db,
    sql`DELETE FROM feed_sync WHERE finished < ${expiry} OR NOT EXISTS(SELECT 1 FROM feeds WHERE id=feed_id AND removed IS NULL) RETURNING 1`,
  );
  const expired = await rows(
    db,
    sql`UPDATE feed_sync SET finished=${new Date(now).toISOString()} WHERE finished IS NULL AND started < ${stale} RETURNING feed_id AS payload`,
  );
  for (const id of new Set(expired.map((row) => Number(row.payload))))
    await rows(db, sql`${trim(id)} RETURNING 1`);
}
export async function history(
  db: DB,
  id: number,
  actor: number,
  requestId?: string,
  limit = 10,
  offset = 0,
) {
  const filter = requestId
    ? sql` AND actor=${actor} AND request_id=${requestId}`
    : sql``;
  const data = await rows(
    db,
    sql`SELECT payload,finished FROM feed_sync WHERE feed_id=${id} ${filter} ORDER BY started DESC,request_id DESC LIMIT ${limit} OFFSET ${offset}`,
  );
  const count = await rows(
    db,
    sql`SELECT count(*) AS payload FROM feed_sync WHERE feed_id=${id} ${filter}`,
  );
  const success = await rows(
    db,
    sql`SELECT stamp AS payload FROM feed_success WHERE feed_id=${id}`,
  );
  const items = data.map((row) => {
    const r: SyncRecord = JSON.parse(row.payload);
    if (
      r.status === "running" &&
      "finished" in row &&
      typeof row.finished === "string"
    ) {
      r.status = "unknown";
      r.finishedAt = row.finished;
    }
    return r;
  });
  return {
    items,
    total: Number(count[0]?.payload ?? 0),
    lastSuccess: success[0]?.payload ?? null,
    offset,
    limit,
  };
}
export async function beginSync(
  db: DB,
  id: number,
  actor: number,
  r: SyncRecord,
) {
  const result = await rows(
    db,
    sql`INSERT INTO feed_sync(feed_id,actor,request_id,started,payload)
 SELECT ${id},${actor},${r.requestId},${r.startedAt},${JSON.stringify(r)} FROM feeds WHERE id=${id} AND removed IS NULL
 ON CONFLICT DO NOTHING RETURNING payload`,
  );
  return result.length > 0;
}
export async function finishSync(
  db: DB,
  source: Feed,
  actor: number,
  r: SyncRecord,
  changes: Partial<Feed>,
) {
  const id = source.id;
  const statements = (updated: boolean) => {
    r.finishedAt = new Date().toISOString();
    if (!updated) {
      r.status = "conflict";
      r.after = null;
      r.count = source.proxies.length;
    }
    const queries = [
      sql`UPDATE feed_sync SET finished=${r.finishedAt},payload=${JSON.stringify(r)} WHERE feed_id=${id} AND actor=${actor} AND request_id=${r.requestId}`,
    ];
    if (r.status === "success")
      queries.push(
        sql`INSERT INTO feed_success(feed_id,stamp) VALUES(${id},${r.finishedAt}) ON CONFLICT(feed_id) DO UPDATE SET stamp=excluded.stamp`,
      );
    queries.push(trim(id));
    return queries;
  };
  const where = sql`id=${id} AND revision=${source.revision} AND removed IS NULL`;
  if ("sqlite" in db)
    db.transaction((tx) => {
      const updated = tx
        .update(lite.feeds)
        .set(changes)
        .where(where)
        .returning({ id: lite.feeds.id })
        .all();
      for (const q of statements(!!updated.length)) tx.run(q);
    });
  else
    await db.transaction(async (tx) => {
      const updated = await tx
        .update(feeds)
        .set(changes)
        .where(where)
        .returning({ id: feeds.id });
      for (const q of statements(!!updated.length)) await tx.execute(q);
    });
}
export async function clearHistory(db: DB, id: number) {
  for (const table of ["feed_sync", "feed_success"])
    await rows(
      db,
      sql`DELETE FROM ${sql.identifier(table)} WHERE feed_id=${id} RETURNING 1`,
    );
}
