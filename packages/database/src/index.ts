import { syncSchema } from "./sync-schema";
import { drizzle as postgres } from "drizzle-orm/bun-sql";
import { SQL } from "bun";
import {
  pgTable,
  serial,
  text,
  boolean,
  customType,
  integer,
  primaryKey,
  timestamp,
} from "drizzle-orm/pg-core";
import { eq, ne, sql, and, or, isNull, inArray, gt } from "drizzle-orm";
import * as lite from "./sqlite";
export { openSQLite } from "./sqlite";
import { randomBytes } from "node:crypto";
import {
  normalizeSourceCode,
  type DownloadMode,
  type Workspace,
  type ProxyConfig,
  type SourceLink,
} from "@egress/contracts";
const jsonb = customType<{ data: unknown }>({
  dataType: () => "jsonb",
  toDriver: (value) => sql`${JSON.stringify(value)}::text::jsonb`,
});
export const users = pgTable("accounts", {
  id: serial().primaryKey(),
  username: text().unique().notNull(),
  role: text().notNull().default("user"),
  active: boolean().notNull().default(true),
  token: text().notNull().unique(),
  password: text(),
  theme: text().default("system").notNull(),
  created: timestamp({ mode: "string" }).defaultNow().notNull(),
  settings: jsonb().$type<Workspace["settings"]>().notNull(),
});
export const credentials = pgTable("credentials", {
  id: serial().primaryKey(),
  owner: integer()
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  kind: text().notNull(),
  key: text().notNull().unique(),
  name: text().notNull(),
  secret: text(),
  counter: integer().default(0).notNull(),
  expires: timestamp({ mode: "date" }),
  used: timestamp({ mode: "date" }),
  created: timestamp({ mode: "date" }).defaultNow().notNull(),
});
export const feeds = pgTable("feeds", {
  id: serial().primaryKey(),
  name: text().notNull(),
  owner: integer().references(() => users.id),
  enabled: boolean().notNull().default(true),
  premium: boolean().notNull().default(false),
  grants: jsonb().$type<number[]>(),
  disabled: jsonb().$type<number[]>().default([]).notNull(),
  proxies: jsonb().$type<ProxyConfig[]>().notNull(),
  urls: jsonb().$type<SourceLink[]>().notNull().default([]),
  checked: timestamp({ mode: "date" }),
  removed: timestamp({ mode: "date" }),
  status: text().notNull().default("local"),
  latency: jsonb().$type<Record<string, string>>().notNull().default({}),
  downloadMode: text("download_mode")
    .$type<DownloadMode>()
    .notNull()
    .default("direct-first"),
  code: text().notNull().default(""),
  revision: integer().default(0).notNull(),
  quota: jsonb().$type<{ used: number; total: number; expire?: number }>(),
});
export const globals = pgTable("globals", {
  id: integer().primaryKey(),
  value: jsonb().$type<Workspace["platform"]>().notNull(),
});
export const archiveRows = pgTable(
  "archive_rows",
  {
    tableName: text("table_name").notNull(),
    recordKey: text("record_key").notNull(),
    payload: jsonb().$type<Record<string, unknown>>().notNull(),
  },
  (table) => [primaryKey({ columns: [table.tableName, table.recordKey] })],
);
export const token = () => randomBytes(24).toString("hex");
import { defaultGroups } from "@egress/contracts";
export const defaults = {
  groups: defaultGroups,
  native: "",
  port: 7897,
  title: "sub-egress",
  rules: [],
};
const schema = `
 CREATE TABLE IF NOT EXISTS accounts(id serial primary key,username text unique not null, role text not null default 'user', active boolean not null default true,token text unique not null,created timestamp not null default now(),settings jsonb not null);
 CREATE TABLE IF NOT EXISTS feeds(id serial primary key,name text not null,owner integer references accounts(id),enabled boolean not null default true,premium boolean not null default false,grants jsonb,disabled jsonb not null default '[]',proxies jsonb not null,quota jsonb);
 CREATE TABLE IF NOT EXISTS globals(id integer primary key,value jsonb not null);
 CREATE TABLE IF NOT EXISTS archive_rows(table_name text not null,record_key text not null,payload jsonb not null,primary key(table_name,record_key));
 ALTER TABLE accounts ADD COLUMN IF NOT EXISTS password text, ADD COLUMN IF NOT EXISTS theme text NOT NULL DEFAULT 'system';
 CREATE TABLE IF NOT EXISTS credentials(id serial PRIMARY KEY,owner integer NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,kind text NOT NULL,key text NOT NULL UNIQUE,name text NOT NULL,secret text,counter int NOT NULL DEFAULT 0,expires timestamp,used timestamp,created timestamp NOT NULL DEFAULT now());
 CREATE INDEX IF NOT EXISTS credentials_owner ON credentials(owner,kind);
 ALTER TABLE feeds ADD COLUMN IF NOT EXISTS download_mode text NOT NULL DEFAULT 'direct-first';
 ALTER TABLE feeds ADD COLUMN IF NOT EXISTS code text NOT NULL DEFAULT '';
 ALTER TABLE feeds ADD COLUMN IF NOT EXISTS urls jsonb NOT NULL DEFAULT '[]', ADD COLUMN IF NOT EXISTS checked timestamp, ADD COLUMN IF NOT EXISTS removed timestamp, ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'local', ADD COLUMN IF NOT EXISTS latency jsonb NOT NULL DEFAULT '{}', ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;
 UPDATE feeds SET urls = (
   SELECT jsonb_agg(jsonb_build_object('url', value, 'format', 'auto') ORDER BY ordinality)
   FROM jsonb_array_elements(urls) WITH ORDINALITY
 ) WHERE jsonb_typeof(urls->0) = 'string';`;
export async function openPostgres(config: SQL.PostgresOrMySQLOptions) {
  const client = new SQL({ ...config, adapter: "postgres" });
  const db = postgres(client);
  try {
    const [session] =
      await client`SELECT current_schema() AS ns, current_setting('TimeZone') AS timezone`;
    if (
      session.timezone !== "UTC" ||
      (config.connection?.search_path &&
        session.ns !== config.connection.search_path)
    )
      throw Error("数据库 Schema 或时区不匹配");
    await client.unsafe(schema + syncSchema).simple();
    await initialize(db);
    await backfillSourceCodes(db);
    return { client, db };
  } catch (error) {
    await client.close();
    throw error;
  }
}
export type Postgres = ReturnType<typeof postgres>;
export type DB = Postgres | ReturnType<typeof lite.openSQLite>["db"];
async function initialize(db: Postgres) {
  await db
    .insert(globals)
    .values({
      id: 1,
      value: { native: "", interval: 12, target: "clash", rules: [] },
    })
    .onConflictDoNothing();
}
function withSourceCode<T extends { name: string; code?: string | null }>(
  feed: T,
) {
  return { ...feed, code: normalizeSourceCode(feed.code ?? "", feed.name) };
}
async function backfillSourceCodes(db: DB) {
  const rows = await ("sqlite" in db
    ? db.select().from(lite.feeds)
    : db.select().from(feeds));
  for (const row of rows) {
    const code = normalizeSourceCode(row.code, row.name);
    if (row.code === code) continue;
    if ("sqlite" in db)
      await db.update(lite.feeds).set({ code }).where(eq(lite.feeds.id, row.id));
    else await db.update(feeds).set({ code }).where(eq(feeds.id, row.id));
  }
}
export async function visible(db: DB, id: number, management = false, admin = false) {
  if ("sqlite" in db) {
    const source = lite.feeds;
    const contains = (column: typeof source.grants | typeof source.disabled) =>
      sql`exists (select 1 from json_each(${column}) where type='integer' and value=${id})`;
    return db
      .select()
      .from(source)
      .where(
        and(
          isNull(source.removed),
          or(
            eq(source.owner, id),
            and(
              isNull(source.owner),
              management && admin
                ? undefined
                : or(isNull(source.grants), contains(source.grants)),
              management ? undefined : sql`not ${contains(source.disabled)}`,
            ),
          ),
        ),
      )
      .orderBy(source.id)
      .then((rows) => rows.map(withSourceCode));
  }
  return db
    .select()
    .from(feeds)
    .where(
      and(
        isNull(feeds.removed),
        or(
          eq(feeds.owner, id),
          and(
            isNull(feeds.owner),
            management && admin
              ? undefined
              : or(
                  isNull(feeds.grants),
                  sql`${feeds.grants} @> jsonb_build_array(${id}::int)`,
                ),
            management
              ? undefined
              : sql`not (${feeds.disabled} @> jsonb_build_array(${id}::int))`,
          ),
        ),
      ),
    )
    .orderBy(feeds.id)
    .then((rows) => rows.map(withSourceCode));
}
export async function seed(db: DB) {
  const members = ["admin", "lin", "alex", "river"].map((username, i) => ({
    username,
    role: i ? "user" : "admin",
    active: i !== 3,
    token: token(),
    settings: defaults,
  }));
  const sources = ["东京", "新加坡", "香港"].map((city, i) => ({
    name: city + " · 本地示例",
    premium: i === 0,
    proxies: [
      {
        name: city,
        type: "trojan",
        server: "edge" + i + ".invalid",
        port: 443,
        password: token(),
      },
    ],
  }));
  if ("sqlite" in db) {
    db.transaction(
      (tx) => {
        if (tx.select({ id: lite.users.id }).from(lite.users).limit(1).get())
          return;
        tx.insert(lite.users).values(members).run();
        tx.insert(lite.feeds).values(sources).run();
        tx.run(sql`UPDATE installation SET initialized=1 WHERE id=1`);
      },
      { behavior: "immediate" },
    );
    return;
  }
  await db.transaction(async (tx) => {
    if ((await tx.select({ id: users.id }).from(users).limit(1)).length) return;
    await tx.insert(users).values(members);
    await tx.insert(feeds).values(sources);
  });
}

export type Account = typeof users.$inferSelect;
type Credential = typeof credentials.$inferSelect;
export type Feed = typeof feeds.$inferSelect;
export function accounts(
  db: DB,
  filter: Partial<Pick<Account, "id" | "active" | "username" | "token">>,
) {
  const table = "sqlite" in db ? lite.users : users;
  const where = and(
    filter.id === undefined ? undefined : eq(table.id, filter.id),
    filter.active === undefined ? undefined : eq(table.active, filter.active),
    filter.username === undefined
      ? undefined
      : eq(table.username, filter.username),
    filter.token === undefined ? undefined : eq(table.token, filter.token),
  );
  return "sqlite" in db
    ? db.select().from(lite.users).where(where).orderBy(lite.users.id)
    : db.select().from(users).where(where).orderBy(users.id);
}
export function addAccount(db: DB, account: typeof users.$inferInsert) {
  return "sqlite" in db
    ? db.insert(lite.users).values(account).onConflictDoNothing().returning()
    : db.insert(users).values(account).onConflictDoNothing().returning();
}
export function updateAccount(db: DB, id: number, changes: Partial<Account>) {
  return "sqlite" in db
    ? db
        .update(lite.users)
        .set(changes)
        .where(eq(lite.users.id, id))
        .returning()
    : db.update(users).set(changes).where(eq(users.id, id)).returning();
}
// 资料与订阅设置共用 JSON，分别原子更新，避免互相覆盖。
// Update profile and subscription fields atomically within the same JSON object.
export function saveProfile(
  db: DB,
  id: number,
  profile: { displayName: string; avatarUrl: string },
) {
  const value = JSON.stringify(profile);
  return "sqlite" in db
    ? db
        .update(lite.users)
        .set({
          settings: sql`json_patch(settings, ${value})`,
        })
        .where(eq(lite.users.id, id))
    : db
        .update(users)
        .set({
          settings: sql`settings || ${value}::text::jsonb`,
        })
        .where(eq(users.id, id));
}
export async function renameAccount(db: DB, id: number, username: string) {
  try {
    const rows = await updateAccount(db, id, { username });
    return rows.length ? "ok" : "missing";
  } catch (error) {
    const cause = error instanceof Error ? (error.cause ?? error) : error;
    const code = (cause as { code?: string })?.code;
    if (
      code === "23505" ||
      code === "SQLITE_CONSTRAINT_UNIQUE" ||
      (cause as { errno?: string })?.errno === "23505"
    )
      return "duplicate";
    throw error;
  }
}
export function saveSettings(
  db: DB,
  id: number,
  settings: Workspace["settings"],
) {
  const value = JSON.stringify(settings);
  return "sqlite" in db
    ? db
        .update(lite.users)
        .set({
          settings: sql`json_set(${value}, '$.avatarUrl', coalesce(json_extract(settings, '$.avatarUrl'), ''), '$.displayName', coalesce(json_extract(settings, '$.displayName'), ''))`,
        })
        .where(eq(lite.users.id, id))
    : db
        .update(users)
        .set({
          settings: sql`${value}::text::jsonb || jsonb_build_object('avatarUrl', coalesce(settings->>'avatarUrl', ''), 'displayName', coalesce(settings->>'displayName', ''))`,
        })
        .where(eq(users.id, id));
}
export function platformRows(db: DB) {
  return "sqlite" in db
    ? db.select().from(lite.globals)
    : db.select().from(globals);
}
export function setPlatform(db: DB, value: Workspace["platform"]) {
  return "sqlite" in db
    ? db.update(lite.globals).set({ value }).where(eq(lite.globals.id, 1))
    : db.update(globals).set({ value }).where(eq(globals.id, 1));
}
// Keep the exact stored representation for compare-and-swap, including legacy SQLite whitespace.
export async function platformSnapshot(db: DB) {
  const [row] =
    "sqlite" in db
      ? await db
          .select({ raw: sql<string>`cast(${lite.globals.value} as text)` })
          .from(lite.globals)
          .where(eq(lite.globals.id, 1))
      : await db
          .select({ raw: sql<string>`${globals.value}::text` })
          .from(globals)
          .where(eq(globals.id, 1));
  if (!row) throw Error("平台配置不可用");
  return { raw: row.raw, value: JSON.parse(row.raw) as Workspace["platform"] };
}
export async function replacePlatform(
  db: DB,
  raw: string,
  value: Workspace["platform"],
) {
  const updated =
    "sqlite" in db
      ? await db
          .update(lite.globals)
          .set({ value })
          .where(
            and(eq(lite.globals.id, 1), sql`${lite.globals.value} = ${raw}`),
          )
          .returning({ id: lite.globals.id })
      : await db
          .update(globals)
          .set({ value })
          .where(
            and(eq(globals.id, 1), sql`${globals.value} = ${raw}::text::jsonb`),
          )
          .returning({ id: globals.id });
  return updated.length === 1;
}
export function addFeed(db: DB, source: typeof feeds.$inferInsert) {
  const row = {
    ...source,
    code: normalizeSourceCode(source.code, source.name),
  };
  return "sqlite" in db
    ? db.insert(lite.feeds).values(row).returning()
    : db.insert(feeds).values(row).returning();
}
export function currentFeeds(db: DB, id?: number) {
  const table = "sqlite" in db ? lite.feeds : feeds;
  const where = and(
    isNull(table.removed),
    id === undefined ? eq(table.enabled, true) : eq(table.id, id),
  );
  return (
    "sqlite" in db
      ? db.select().from(lite.feeds).where(where)
      : db.select().from(feeds).where(where)
  ).then((rows) => rows.map(withSourceCode));
}
export { backfillSourceCodes };
export function changeFeed(
  db: DB,
  source: Feed,
  changes: Partial<Feed>,
  latency?: Feed["latency"],
) {
  const table = "sqlite" in db ? lite.feeds : feeds;
  const where = and(
    eq(table.id, source.id),
    eq(table.revision, source.revision),
    isNull(table.removed),
  );
  return "sqlite" in db
    ? db
        .update(lite.feeds)
        .set(
          latency
            ? {
                latency: sql`json_patch(${lite.feeds.latency}, ${JSON.stringify(latency)})`,
              }
            : changes,
        )
        .where(where)
        .returning({ id: lite.feeds.id })
    : db
        .update(feeds)
        .set(
          latency
            ? {
                latency: sql`${feeds.latency} || ${JSON.stringify(latency)}::text::jsonb`,
              }
            : changes,
        )
        .where(where)
        .returning({ id: feeds.id });
}

type KeyFilter = {
  owner?: number;
  kinds?: string[];
  key?: string;
  valid?: boolean;
};
function keyCondition(
  table: typeof credentials | typeof lite.credentials,
  filter: KeyFilter,
) {
  return and(
    filter.owner === undefined ? undefined : eq(table.owner, filter.owner),
    filter.kinds ? inArray(table.kind, filter.kinds) : undefined,
    filter.key === undefined ? undefined : eq(table.key, filter.key),
    filter.valid
      ? or(isNull(table.expires), gt(table.expires, new Date()))
      : undefined,
  );
}
export function keysFor(db: DB, filter: KeyFilter) {
  return "sqlite" in db
    ? db
        .select()
        .from(lite.credentials)
        .where(keyCondition(lite.credentials, filter))
    : db.select().from(credentials).where(keyCondition(credentials, filter));
}
export function addKey(db: DB, key: typeof credentials.$inferInsert) {
  return "sqlite" in db
    ? db.insert(lite.credentials).values(key)
    : db.insert(credentials).values(key);
}
export function updateKey(
  db: DB,
  id: number,
  changes: Partial<Credential>,
  counter?: number,
) {
  const table = "sqlite" in db ? lite.credentials : credentials;
  const where = and(
    eq(table.id, id),
    counter === undefined ? undefined : eq(table.counter, counter),
  );
  return "sqlite" in db
    ? db
        .update(lite.credentials)
        .set(changes)
        .where(where)
        .returning({ id: lite.credentials.id })
    : db
        .update(credentials)
        .set(changes)
        .where(where)
        .returning({ id: credentials.id });
}
export function renameApiKey(db: DB, owner: number, id: number, name: string) {
  const table = "sqlite" in db ? lite.credentials : credentials;
  const where = and(
    eq(table.owner, owner),
    eq(table.kind, "api"),
    eq(table.id, id),
  );
  return "sqlite" in db
    ? db
        .update(lite.credentials)
        .set({ name })
        .where(where)
        .returning({ id: lite.credentials.id })
    : db
        .update(credentials)
        .set({ name })
        .where(where)
        .returning({ id: credentials.id });
}
// 单次条件更新确保并发兑换和撤销只有一个成功。
// A conditional write gives redemption and revocation a single winner.
export function finishTicket(
  db: DB,
  owner: number,
  id: number,
  redeem: boolean,
) {
  const table = "sqlite" in db ? lite.credentials : credentials;
  const now = new Date();
  const where = and(
    eq(table.owner, owner),
    eq(table.id, id),
    eq(table.kind, "ticket"),
    isNull(table.used),
    gt(table.expires, now),
  );
  const changes = redeem ? { used: now } : { kind: "revoked-ticket" };
  return "sqlite" in db
    ? db
        .update(lite.credentials)
        .set(changes)
        .where(where)
        .returning({ id: lite.credentials.id })
    : db
        .update(credentials)
        .set(changes)
        .where(where)
        .returning({ id: credentials.id });
}
export function revokeKeys(
  db: DB,
  filter: { owner: number; kinds: string[] } | { key: string; kinds: string[] },
) {
  return "sqlite" in db
    ? db.delete(lite.credentials).where(keyCondition(lite.credentials, filter))
    : db.delete(credentials).where(keyCondition(credentials, filter));
}
type PasswordProof = { passkeyId: number; sessionKey: string };
export async function resetPassword(
  db: DB,
  id: number,
  password: string | null,
  proof?: PasswordProof,
) {
  if (password === null && !proof) return false;
  const filter = { owner: id, kinds: ["session", "ticket"] };
  // 与撤销凭据共用账号锁，避免验证后密钥已被删除。
  // Serialize with credential removal and recheck the verified key and session.
  function proofCondition(
    table: typeof credentials | typeof lite.credentials,
    verified: PasswordProof,
  ) {
    return and(
      eq(table.owner, id),
      or(
        and(eq(table.kind, "passkey"), eq(table.id, verified.passkeyId)),
        and(
          eq(table.kind, "session"),
          eq(table.key, verified.sessionKey),
          gt(table.expires, new Date()),
        ),
      ),
    );
  }
  const revoke = (table: typeof credentials | typeof lite.credentials) =>
    and(
      keyCondition(table, filter),
      proof ? ne(table.key, proof.sessionKey) : undefined,
    );
  if ("sqlite" in db) {
    return db.transaction(
      (tx) => {
        if (
          proof &&
          tx
            .select({ id: lite.credentials.id })
            .from(lite.credentials)
            .where(proofCondition(lite.credentials, proof))
            .all().length !== 2
        )
          return false;
        tx.update(lite.users)
          .set({ password })
          .where(eq(lite.users.id, id))
          .run();
        tx.delete(lite.credentials).where(revoke(lite.credentials)).run();
        return true;
      },
      { behavior: "immediate" },
    );
  }
  return db.transaction(async (tx) => {
    if (proof) {
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, id))
        .for("update");
      if (
        (
          await tx
            .select({ id: credentials.id })
            .from(credentials)
            .where(proofCondition(credentials, proof))
            .for("update")
        ).length !== 2
      )
        return false;
    }
    await tx.update(users).set({ password }).where(eq(users.id, id));
    await tx.delete(credentials).where(revoke(credentials));
    return true;
  });
}
export const securityKinds = ["passkey", "oidc", "github", "api"];
export async function removeKey(db: DB, owner: number, id: number) {
  const filter = { owner, kinds: securityKinds };
  function allowed(account: Account | undefined, keys: Credential[]) {
    const target = keys.find((key) => key.id === id);
    return (
      account &&
      target &&
      (target.kind === "api" ||
        account.password ||
        keys.some((key) => key.kind !== "api" && key.id !== id))
    );
  }
  if ("sqlite" in db)
    return db.transaction(
      (tx) => {
        const account = tx
          .select()
          .from(lite.users)
          .where(eq(lite.users.id, owner))
          .get();
        const keys = tx
          .select()
          .from(lite.credentials)
          .where(keyCondition(lite.credentials, filter))
          .all();
        if (!allowed(account, keys)) return false;
        tx.delete(lite.credentials)
          .where(
            and(eq(lite.credentials.id, id), eq(lite.credentials.owner, owner)),
          )
          .run();
        return true;
      },
      { behavior: "immediate" },
    );
  return db.transaction(async (tx) => {
    const [account] = await tx
      .select()
      .from(users)
      .where(eq(users.id, owner))
      .for("update");
    const keys = await tx
      .select()
      .from(credentials)
      .where(keyCondition(credentials, filter));
    if (!allowed(account, keys)) return false;
    await tx
      .delete(credentials)
      .where(and(eq(credentials.id, id), eq(credentials.owner, owner)));
    return true;
  });
}

export * from "./sync";
