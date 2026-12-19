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
import { eq, sql, and, or, isNull } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import type { Workspace, ProxyConfig } from "@egress/contracts";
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
  urls: jsonb().$type<string[]>().notNull().default([]),
  checked: timestamp({ mode: "date" }),
  removed: timestamp({ mode: "date" }),
  status: text().notNull().default("local"),
  latency: jsonb().$type<Record<string, string>>().notNull().default({}),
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
 ALTER TABLE feeds ADD COLUMN IF NOT EXISTS urls jsonb NOT NULL DEFAULT '[]', ADD COLUMN IF NOT EXISTS checked timestamp, ADD COLUMN IF NOT EXISTS removed timestamp, ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'local', ADD COLUMN IF NOT EXISTS latency jsonb NOT NULL DEFAULT '{}', ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;`;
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
    await client.unsafe(schema).simple();
    await initialize(db);
    return { client, db };
  } catch (error) {
    await client.close();
    throw error;
  }
}
export type DB = ReturnType<typeof postgres>;
async function initialize(db: DB) {
  await db
    .insert(globals)
    .values({
      id: 1,
      value: { native: "", interval: 12, target: "clash", rules: [] },
    })
    .onConflictDoNothing();
}
export function visible(db: DB, id: number, management = false, admin = false) {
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
    .orderBy(feeds.id);
}
export async function seed(db: DB) {
  await db.transaction(async (tx) => {
    if ((await tx.select({ id: users.id }).from(users).limit(1)).length) return;
    await tx.insert(users).values(
      ["admin", "lin", "alex", "river"].map((username, i) => ({
        username,
        role: i ? "user" : "admin",
        active: i !== 3,
        token: token(),
        settings: defaults,
      })),
    );
    await tx.insert(feeds).values(
      ["东京", "新加坡", "香港"].map((city, i) => ({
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
      })),
    );
  });
}
