import { syncSchema } from "./sync-schema";
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { sqliteTable, integer, text } from "drizzle-orm/sqlite-core";
import { eq, sql } from "drizzle-orm";
import {
  normalizeSourceCode,
  type DownloadMode,
  type Workspace,
  type ProxyConfig,
  type SourceLink,
} from "@egress/contracts";

const primary = () => integer().primaryKey({ autoIncrement: true });
const date = () => integer({ mode: "timestamp_ms" });
const flag = () => integer({ mode: "boolean" }).notNull();
const json = <Value>() => text({ mode: "json" }).$type<Value>();
const now = sql`(unixepoch() * 1000)`;
export const users = sqliteTable("accounts", {
  id: primary(),
  username: text().unique().notNull(),
  role: text().notNull().default("user"),
  active: flag().default(true),
  token: text().unique().notNull(),
  password: text(),
  theme: text().notNull().default("system"),
  created: text()
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
  settings: json<Workspace["settings"]>().notNull(),
});
export const credentials = sqliteTable("credentials", {
  id: primary(),
  owner: integer()
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  kind: text().notNull(),
  key: text().unique().notNull(),
  name: text().notNull(),
  secret: text(),
  counter: integer().notNull().default(0),
  expires: date(),
  used: date(),
  created: date().notNull().default(now),
});
export const feeds = sqliteTable("feeds", {
  id: primary(),
  name: text().notNull(),
  owner: integer().references(() => users.id),
  enabled: flag().default(true),
  premium: flag().default(false),
  grants: json<number[]>(),
  disabled: json<number[]>().notNull().default([]),
  proxies: json<ProxyConfig[]>().notNull(),
  urls: json<SourceLink[]>().notNull().default([]),
  checked: date(),
  removed: date(),
  status: text().notNull().default("local"),
  latency: json<Record<string, string>>().notNull().default({}),
  downloadMode: text("download_mode")
    .$type<DownloadMode>()
    .notNull()
    .default("direct-first"),
  code: text().notNull().default(""),
  revision: integer().notNull().default(0),
  quota: json<{ used: number; total: number; expire?: number }>(),
});
export const globals = sqliteTable("globals", {
  id: integer().primaryKey(),
  value: json<Workspace["platform"]>().notNull(),
});

const migration = `
  CREATE TABLE accounts(
    id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL DEFAULT 'user', active INTEGER NOT NULL DEFAULT 1,
    token TEXT NOT NULL UNIQUE, password TEXT, theme TEXT NOT NULL DEFAULT 'system',
    created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, settings TEXT NOT NULL
  );
  CREATE TABLE credentials(
    id INTEGER PRIMARY KEY AUTOINCREMENT, owner INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL, secret TEXT,
    counter INTEGER NOT NULL DEFAULT 0, expires INTEGER, used INTEGER,
    created INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
  );
  CREATE INDEX credentials_owner ON credentials(owner,kind);
  CREATE TABLE feeds(
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, owner INTEGER REFERENCES accounts(id),
    enabled INTEGER NOT NULL DEFAULT 1, premium INTEGER NOT NULL DEFAULT 0, grants TEXT,
    disabled TEXT NOT NULL DEFAULT '[]', proxies TEXT NOT NULL, urls TEXT NOT NULL DEFAULT '[]',
    checked INTEGER, removed INTEGER, status TEXT NOT NULL DEFAULT 'local',
    latency TEXT NOT NULL DEFAULT '{}', revision INTEGER NOT NULL DEFAULT 0, quota TEXT
  );
  CREATE TABLE globals(id INTEGER PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE installation(id INTEGER PRIMARY KEY CHECK(id=1), initialized INTEGER NOT NULL);
  INSERT INTO installation VALUES(1,0);
  PRAGMA user_version=2;
`;

export function openSQLite(path: string, create: boolean) {
  const client = new Database(path, { create, readwrite: true, strict: true });
  try {
    client.exec("PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON");
    const version = client.query("PRAGMA user_version").values()[0]?.[0];
    if (
      create
        ? version !== 0 || client.query("SELECT 1 FROM sqlite_master").get()
        : version !== 1 && version !== 2
    )
      throw Error("SQLite 数据库版本不匹配，请检查数据目录并备份原库");
    client.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL");
    if (version === 1)
      client
        .transaction(() => {
          client.exec(`
          UPDATE feeds SET urls = (
            SELECT json_group_array(json_object('url',value,'format','auto') ORDER BY key)
            FROM json_each(feeds.urls)
          ) WHERE json_type(urls,'$[0]')='text';
          PRAGMA user_version=2;
        `);
        })
        .immediate();
    const db = Object.assign(drizzle(client), { sqlite: true as const });
    if (create)
      client
        .transaction(() => {
          client.exec(migration);
          db.insert(globals)
            .values({
              id: 1,
              value: { native: "", interval: 12, target: "clash", rules: [] },
            })
            .run();
        })
        .immediate();
    client
      .transaction(() => {
        if (
          !client
            .query(
              "SELECT 1 FROM pragma_table_info('feeds') WHERE name='download_mode'",
            )
            .get()
        )
          client.exec(
            "ALTER TABLE feeds ADD COLUMN download_mode TEXT NOT NULL DEFAULT 'direct-first'",
          );
        if (
          !client
            .query(
              "SELECT 1 FROM pragma_table_info('feeds') WHERE name='code'",
            )
            .get()
        )
          client.exec(
            "ALTER TABLE feeds ADD COLUMN code TEXT NOT NULL DEFAULT ''",
          );
      })
      .immediate();
    for (const row of db.select().from(feeds).all()) {
      const code = normalizeSourceCode(row.code, row.name);
      if (row.code !== code)
        db.update(feeds).set({ code }).where(eq(feeds.id, row.id)).run();
    }
    client.exec(syncSchema);
    const initialized = () => {
      const state = client
        .query("SELECT initialized FROM installation WHERE id=1")
        .values()[0]?.[0];
      if (state !== 0 && state !== 1) throw Error("缺少初始化记录");
      return state === 1;
    };
    if (
      initialized() !==
        !!client.query("SELECT 1 FROM accounts LIMIT 1").get() ||
      !client.query("SELECT 1 FROM globals WHERE id=1").get()
    )
      throw Error("数据库初始化状态异常，请恢复备份");
    function setup(account: typeof users.$inferInsert) {
      return client
        .transaction(() => {
          if (
            initialized() ||
            client.query("SELECT 1 FROM accounts LIMIT 1").get()
          )
            return;
          const user = db
            .insert(users)
            .values({ ...account, role: "admin" })
            .returning()
            .get();
          client.exec("UPDATE installation SET initialized=1 WHERE id=1");
          return user.id;
        })
        .immediate();
    }
    return { db, client, initialized, setup, close: () => client.close() };
  } catch (error) {
    client.close();
    throw error;
  }
}
