import { test, expect } from "bun:test";
import { Failure } from "./commands";
import { refreshSource } from "./sources";
import type { RequestApi } from "./client";
const source = { id: 2, revision: 1 } as Parameters<typeof refreshSource>[1];
test("网关错误后只回读匹配的请求，不重发 POST", async () => {
  let writes = 0,
    key = "",
    reads = 0;
  const request = async (path: string, method: string) => {
    if (method === "POST") {
      writes++;
      key = path.split("=")[1]!;
      throw new Failure(5, "HTTP_502", "gateway");
    }
    if (path === "workspace") return { sources: [{ id: 2, revision: 2 }] };
    return {
      total: 1,
      offset: 0,
      limit: 1,
      lastSuccess: null,
      items: [
        {
          requestId: ++reads === 1 ? crypto.randomUUID() : key,
          startedAt: "start",
          finishedAt: "end",
          status: "success",
          trigger: "manual",
          before: 1,
          after: 2,
          count: 2,
          attempts: [],
        },
      ],
    };
  };
  const result = await refreshSource(
    request as RequestApi,
    source,
    true,
    "default",
    [1],
  );
  expect(result.record?.requestId).toBe(key);
  expect(reads).toBe(2);
  expect(writes).toBe(1);
});
test("旧服务无响应时版本变化不等于本次成功", async () => {
  const request = async (path: string) => {
    if (path === "workspace") return { sources: [{ id: 2, revision: 2 }] };
    throw new Failure(8, "UNCERTAIN", "no response");
  };
  await expect(
    refreshSource(request as RequestApi, source, false, "default", []),
  ).rejects.toMatchObject({ code: "UNCERTAIN", data: { observed: 2 } });
});
