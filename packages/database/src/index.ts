import { drizzle as postgres } from "drizzle-orm/node-postgres";
import { Pool, type PoolConfig } from "pg";
import { readFileSync } from "node:fs";
import {
  pgTable,
  serial,
  text,
  boolean,
  jsonb,
  integer,
  primaryKey,
  timestamp,
} from "drizzle-orm/pg-core";
import { eq, sql, and, or, isNull } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import type { Workspace, ProxyConfig } from "@egress/contracts";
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
export async function openLocal(test = false, requestedSchema = "sandbox") {
  if (!/^[a-z][a-z0-9_]{0,50}$/.test(requestedSchema))
    throw Error("本地 Schema 名称无效");
  const namespace = test
    ? "check_" + randomBytes(8).toString("hex")
    : requestedSchema;
  const config = {
    host: "127.0.0.1",
    port: 15432,
    user: "sub_egress_dev",
    database: "sub_egress_dev",
    password:
      process.env.SUB_EGRESS_DEV_PASSWORD ||
      readFileSync(
        new URL("../../../.git/local-dev/pg-dev.key", import.meta.url),
        "utf8",
      ).trim(),
    application_name: test ? "sub-egress-test" : "sub-egress-preview",
    max: test ? 2 : 4,
    connectionTimeoutMillis: 7000,
    options: "-c search_path=" + namespace + " -c timezone=UTC",
  };
  const control = new Pool({ ...config, max: 1 });
  try {
    const { rows } = await control.query(
      "SELECT current_database() AS db,current_user AS account",
    );
    if (rows[0]?.db !== config.database || rows[0].account !== config.user)
      throw Error("开发库身份校验失败");
    await control.query(
      `CREATE SCHEMA ${test ? "" : "IF NOT EXISTS"} "${namespace}"`,
    );
    const store = await openPostgres(config);
    return {
      ...store,
      close: async () => {
        await store.client.end();
        try {
          if (test && /^check_[0-9a-f]{16}$/.test(namespace)) {
            await control.query(`DROP SCHEMA "${namespace}" CASCADE`);
            if (
              (
                await control.query(
                  "select 1 from pg_namespace where nspname=$1",
                  [namespace],
                )
              ).rowCount
            )
              throw Error("测试 schema 清理失败");
          }
        } finally {
          await control.end();
        }
      },
    };
  } catch (error) {
    await control.end();
    throw error;
  }
}
export async function openPostgres(config: PoolConfig) {
  const client = new Pool(config);
  client.on("error", () =>
    console.warn("数据库空闲连接中断，将在下次请求重连"),
  );
  const db = postgres(client);
  try {
    await client.query(schema);
    await initialize(db);
    return { client, db };
  } catch (error) {
    await client.end();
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
