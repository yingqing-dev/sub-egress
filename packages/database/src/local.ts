import { SQL } from "bun";
import { randomBytes } from "node:crypto";
import { openPostgres } from "./index";

export async function openLocal(test = false, requestedSchema = "sandbox") {
  if (!/^[a-z][a-z0-9_]{0,50}$/.test(requestedSchema))
    throw Error("本地 Schema 名称无效");
  const namespace = test
    ? "check_" + randomBytes(8).toString("hex")
    : requestedSchema;
  const config = {
    hostname: "127.0.0.1",
    port: 15432,
    username: "sub_egress_dev",
    database: "sub_egress_dev",
    password:
      process.env.SUB_EGRESS_DEV_PASSWORD ||
      (
        await Bun.file(
          new URL("../../../.git/local-dev/pg-dev.key", import.meta.url),
        ).text()
      ).trim(),
    max: test ? 2 : 4,
    connectionTimeout: 7,
    connection: {
      application_name: test ? "sub-egress-test" : "sub-egress-preview",
      search_path: namespace,
      timezone: "UTC",
    },
  };
  const control = new SQL({ ...config, adapter: "postgres", max: 1 });
  let created = false;
  const cleanup = async () => {
    try {
      if (created && test && /^check_[0-9a-f]{16}$/.test(namespace)) {
        await control`DROP SCHEMA ${control(namespace)} CASCADE`;
        if (
          (await control`select 1 from pg_namespace where nspname=${namespace}`)
            .length
        )
          throw Error("测试 schema 清理失败");
      }
    } finally {
      await control.close();
    }
  };
  try {
    const [identity] =
      await control`SELECT current_database() AS db,current_user AS account`;
    if (identity.db !== config.database || identity.account !== config.username)
      throw Error("开发库身份校验失败");
    if (test) await control`CREATE SCHEMA ${control(namespace)}`;
    else await control`CREATE SCHEMA IF NOT EXISTS ${control(namespace)}`;
    created = true;
    const store = await openPostgres(config);
    return {
      ...store,
      close: async () => {
        try {
          await store.client.close();
        } finally {
          await cleanup();
        }
      },
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
