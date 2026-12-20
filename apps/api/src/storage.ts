import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Database } from "bun:sqlite";
import {
  openSQLite,
  openPostgres,
  users,
  defaults,
  token,
} from "@egress/database";

export function storageConfig(env: Record<string, string | undefined>) {
  const provider = env.DB_PROVIDER;
  if (
    provider !== undefined &&
    provider !== "sqlite" &&
    provider !== "postgres"
  )
    throw Error("DB_PROVIDER 必须是 sqlite 或 postgres");
  const docker = env.SUB_EGRESS_CONTAINER === "1";
  const directory =
    env.DATA_DIR ??
    (docker
      ? "/app/data"
      : join(homedir(), "Library/Application Support/Sub-Egress"));
  if (!isAbsolute(directory)) throw Error("DATA_DIR 需要使用绝对路径");
  const url = env.DATABASE_URL;
  if (url !== undefined || provider === "postgres") {
    if (
      provider === "sqlite" ||
      !url ||
      !/^postgres(ql)?:\/\//.test(url) ||
      !URL.canParse(url)
    )
      throw Error("请检查 PostgreSQL 配置，未切换到 SQLite");
    const origin = env.PUBLIC_ORIGIN;
    if (
      !origin ||
      !URL.canParse(origin) ||
      !origin.startsWith("https://") ||
      new URL(origin).origin !== origin
    )
      throw Error("PostgreSQL 部署需要 HTTPS PUBLIC_ORIGIN");
    return {
      provider: "postgres",
      url,
      origin,
      directory,
      docker,
      port: 8000,
    } as const;
  }
  if (env.PUBLIC_ORIGIN !== undefined)
    throw Error("检测到服务器源站，请恢复 DATABASE_URL");
  const port = Number(env.PORT ?? 8000);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error("PORT 必须在 1 到 65535 之间");
  return {
    provider: "sqlite",
    directory,
    docker,
    port: docker ? 8000 : port,
    origin: new URL(`http://127.0.0.1:${port}`).origin,
  } as const;
}

export async function openStorage(config: ReturnType<typeof storageConfig>) {
  const { directory } = config;
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const marker = join(directory, "provider");
  const file = join(directory, "sub-egress.db");
  const previous = existsSync(marker)
    ? readFileSync(marker, "utf8")
    : undefined;
  if (previous !== undefined && previous !== config.provider)
    throw Error("数据库类型与数据目录不一致，请恢复原配置或选择独立目录");
  if (config.provider === "postgres") {
    if (existsSync(file))
      throw Error("当前目录包含 SQLite 数据，请指定独立 DATA_DIR");
    if (!previous) writeFileSync(marker, "postgres", { mode: 0o600 });
    const { client, db } = await openPostgres({
      url: config.url,
      connection: { timezone: "UTC" },
      connectionTimeout: 7,
    });
    if (!(await db.select({ id: users.id }).from(users).limit(1)).length) {
      await client.close();
      throw Error("PostgreSQL 尚未初始化，请先完成迁移");
    }
    return { db, close: () => client.close(), setup: undefined };
  }
  const lock = new Database(join(directory, "instance.lock"));
  try {
    lock.exec("PRAGMA busy_timeout=0; BEGIN EXCLUSIVE");
  } catch {
    lock.close();
    throw Error("数据目录已被占用或不可写，请检查其他运行实例");
  }
  try {
    const create = !existsSync(file);
    if (previous && create)
      throw Error("SQLite 数据库已丢失，请恢复完整数据目录");
    const store = openSQLite(file, create);
    try {
      if (!previous) writeFileSync(marker, "sqlite", { mode: 0o600 });
      const codeFile = join(directory, "setup-code");
      const code = store.initialized() ? undefined : token();
      const expires = Date.now() + 15 * 60000;
      if (code) writeFileSync(codeFile, code + "\n", { mode: 0o600 });
      const setup = code
        ? {
            code,
            codeFile,
            pending: () => !store.initialized(),
            accepts: (value: string) =>
              value === code && Date.now() < expires && !store.initialized(),
            create(username: string, password: string) {
              if (Date.now() >= expires) return;
              const id = store.setup({
                username,
                password,
                settings: defaults,
                token: token(),
              });
              if (id) writeFileSync(codeFile, "");
              return id;
            },
          }
        : undefined;
      return {
        db: store.db,
        setup,
        close() {
          try {
            store.close();
          } finally {
            lock.close();
          }
        },
      };
    } catch (error) {
      store.close();
      throw error;
    }
  } catch (error) {
    lock.close();
    throw error;
  }
}
