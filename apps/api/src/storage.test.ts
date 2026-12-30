import { expect, test } from "bun:test";
import { openStorage, storageConfig } from "./storage";
import {
  cpSync,
  mkdtempSync,
  writeFileSync,
  existsSync,
  readFileSync,
} from "node:fs";
import { Database } from "bun:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addKey,
  keysFor,
  removeKey,
  token,
  openSQLite,
  defaults,
  addFeed,
  visible,
  changeFeed,
  beginSync,
  history,
  pruneSync,
  currentFeeds,
  accounts,
} from "@egress/database";

const server = {
  DATABASE_URL: "postgresql://db.invalid/example",
  PUBLIC_ORIGIN: "https://test.invalid",
};

const folder = () => mkdtempSync(join(tmpdir(), "sub-egress-"));
test("SQLite 按原顺序迁移已有订阅地址，重复打开不重复包装", async () => {
  const path = join(folder(), "source.db");
  const store = openSQLite(path, true);
  await addFeed(store.db, { name: "demo", proxies: [] });
  store.close();
  const legacy = new Database(path);
  legacy.exec(
    `UPDATE feeds SET urls='["https://a.invalid","https://b.invalid"]'; PRAGMA user_version=1;`,
  );
  legacy.close();
  for (let i = 0; i < 2; i++) {
    const reopened = openSQLite(path, false);
    try {
      const [feed] = await currentFeeds(reopened.db);
      expect(feed?.urls).toEqual([
        { format: "auto", url: "https://a.invalid" },
        { format: "auto", url: "https://b.invalid" },
      ]);
    } finally {
      reopened.close();
    }
  }
});
test("无法连接 PG 时不建 SQLite，恢复配置前不能当作新站", async () => {
  const directory = folder();
  const config = storageConfig({
    ...server,
    DATABASE_URL: "postgresql://127.0.0.1:1/unavailable",
    DATA_DIR: directory,
  });
  await expect(openStorage(config)).rejects.toThrow();
  await expect(
    openStorage(storageConfig({ DATA_DIR: directory })),
  ).rejects.toThrow();
  expect(existsSync(join(directory, "sub-egress.db"))).toBe(false);
});

test("拒绝损坏库和未来版本，不重建或回写", async () => {
  for (const future of [false, true]) {
    const directory = folder();
    const file = join(directory, "sub-egress.db");
    if (future) {
      const client = new Database(file);
      client.exec("PRAGMA user_version=999");
      client.close();
    } else writeFileSync(file, "broken");
    const before = readFileSync(file);
    await expect(
      openStorage(storageConfig({ DATA_DIR: directory })),
    ).rejects.toThrow();
    expect(readFileSync(file).equals(before)).toBe(true);
  }
});

test("停机备份恢复到独立目录，保留授权、账号与订阅令牌", async () => {
  const directory = folder();
  const store = await openStorage(storageConfig({ DATA_DIR: directory }));
  const owner = store.setup!.create("owner", await Bun.password.hash(token()))!;
  const [account] = await accounts(store.db, { id: owner });
  await addFeed(store.db, { name: "restricted", grants: [owner], proxies: [] });
  await store.close();
  const backup = folder();
  cpSync(directory, backup, { recursive: true });
  const restored = await openStorage(storageConfig({ DATA_DIR: backup }));
  try {
    expect(restored.setup).toBeUndefined();
    expect(
      (await accounts(restored.db, { token: account!.token }))[0]?.id,
    ).toBe(owner);
    expect(await visible(restored.db, owner)).toHaveLength(1);
    expect(await visible(restored.db, owner + 1)).toHaveLength(0);
  } finally {
    await restored.close();
  }
});
test("已有目录缺库、丢失 PG 配置及重复实例均停止", async () => {
  for (const provider of ["sqlite", "postgres"]) {
    const directory = folder();
    writeFileSync(join(directory, "provider"), provider);
    await expect(
      openStorage(storageConfig({ DATA_DIR: directory })),
    ).rejects.toThrow();
    expect(existsSync(join(directory, "sub-egress.db"))).toBe(false);
  }
  const config = storageConfig({ DATA_DIR: folder() });
  const store = await openStorage(config);
  try {
    await expect(openStorage(config)).rejects.toThrow();
  } finally {
    await store.close();
  }
  const reopened = await openStorage(config);
  expect(reopened.setup?.pending()).toBe(true);
  await reopened.close();
});

test("SQLite 数值授权、并发测活和最后一个登录凭据", async () => {
  const file = join(folder(), "test.db");
  const store = openSQLite(file, true);
  const { db, client } = store;
  try {
    const owner = store.setup({
      username: "owner",
      token: token(),
      settings: defaults,
    })!;
    for (const kind of ["passkey", "github"])
      await addKey(db, { owner, kind, key: token(), name: kind });
    const keys = await keysFor(db, { owner });
    const deleted = await Promise.all(
      keys.map((key) => removeKey(db, owner, key.id)),
    );
    expect(deleted.filter(Boolean)).toHaveLength(1);
    expect(await keysFor(db, { owner })).toHaveLength(1);
    const [feed] = await addFeed(db, {
      name: "shared",
      proxies: [],
      grants: [owner],
    });
    expect(await visible(db, owner)).toHaveLength(1);
    client.run("UPDATE feeds SET grants=?", [JSON.stringify([String(owner)])]);
    expect(await visible(db, owner)).toHaveLength(0);
    await Promise.all([
      changeFeed(db, feed!, {}, { "0": "10 ms" }),
      changeFeed(db, feed!, {}, { "1": "15 ms" }),
    ]);
    expect((await currentFeeds(db))[0]?.latency).toEqual({
      "0": "10 ms",
      "1": "15 ms",
    });
    client.exec("DELETE FROM accounts");
    expect(await keysFor(db, { owner })).toHaveLength(0);
    expect(
      store.setup({ username: "another", token: token(), settings: defaults }),
    ).toBeUndefined();
  } finally {
    store.close();
  }
  expect(() => openSQLite(file, false)).toThrow();
});

test("Mac 与容器新装默认 SQLite，宿主端口独立于容器端口", () => {
  expect(storageConfig({}).provider).toBe("sqlite");
  expect(storageConfig({ PORT: "8200" }).port).toBe(8200);
  expect(storageConfig({ SUB_EGRESS_CONTAINER: "1", PORT: "8200" })).toEqual({
    provider: "sqlite",
    directory: "/app/data",
    docker: true,
    port: 8000,
    origin: "http://127.0.0.1:8200",
  });
});

test("已有 PostgreSQL 无须新增配置，缺失或冲突配置不允许回落", () => {
  expect(storageConfig(server).provider).toBe("postgres");
  expect(storageConfig({ ...server, SUB_EGRESS_CONTAINER: "1" }).provider).toBe(
    "postgres",
  );
  for (const env of [
    { DB_PROVIDER: "postgres" },
    { DB_PROVIDER: "other" },
    { DATABASE_URL: "" },
    { PUBLIC_ORIGIN: server.PUBLIC_ORIGIN },
    { DATABASE_URL: server.DATABASE_URL },
    { ...server, DB_PROVIDER: "sqlite" },
    { ...server, PUBLIC_ORIGIN: "http://test.invalid" },
    { ...server, DATABASE_URL: "not-a-url" },
    { PORT: "0" },
    { DATA_DIR: "relative" },
  ])
    expect(() => storageConfig(env)).toThrow();
});

test("SQLite 中断任务重启后按 unknown 查询，超期清理不影响来源", async () => {
  const file = join(folder(), "interrupt.db");
  const store = openSQLite(file, true);
  const [source] = await addFeed(store.db, { name: "test", proxies: [] });
  const id = source!.id,
    requestId = crypto.randomUUID();
  await beginSync(store.db, id, 1, {
    requestId,
    trigger: "manual",
    startedAt: new Date().toISOString(),
    finishedAt: null,
    status: "running",
    before: 0,
    after: null,
    count: 0,
    attempts: [],
  });
  store.close();
  const reopened = openSQLite(file, false);
  try {
    await pruneSync(reopened.db, Date.now() + 21 * 60000);
    expect(
      (await history(reopened.db, id, 1, requestId)).items[0]?.status,
    ).toBe("unknown");
    expect((await history(reopened.db, id, 2, requestId)).total).toBe(0);
    await pruneSync(reopened.db, Date.now() + 31 * 86400000);
    expect((await history(reopened.db, id, 1)).total).toBe(0);
    expect((await currentFeeds(reopened.db, id)).length).toBe(1);
  } finally {
    reopened.close();
  }
});
