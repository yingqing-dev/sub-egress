import { probeFailure } from "@egress/contracts";
import { join } from "node:path";
import { existsSync, readdirSync, unlinkSync } from "node:fs";
import { base, privateDirectory, read, save } from "./files";
import { Failure, usage, names, commands } from "./commands";
import type { Workspace } from "@egress/contracts";

type Credentials = { server: string; token: string };
type Session = Credentials & { id: number };
type Identity = {
  id: number;
  username: string;
  role: string;
  operations: string[];
  protocol: number;
};
const profiles = join(base, "profiles");
export function origin(value: string | undefined) {
  if (!value || !URL.canParse(value)) usage("请提供 --server 管理源站");
  const u = new URL(value);
  if (
    u.username ||
    u.password ||
    u.pathname !== "/" ||
    u.search ||
    u.hash ||
    !(
      u.protocol === "https:" ||
      (u.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname))
    )
  )
    usage("请使用 HTTPS 源站或本机回环地址");
  return u.origin;
}
export function profileName(input?: string, login = false) {
  if (input && !/^[a-zA-Z0-9_-]{1,48}$/.test(input))
    usage("实例名称仅支持字母、数字、下划线和连字符");
  if (input) return input;
  if (!login && existsSync(profiles)) {
    const files = readdirSync(profiles).filter((x) => x.endsWith(".json"));
    if (files.length > 1) usage("存在多个实例，请指定 --profile");
    if (files.length === 1) return profileName(files[0]!.slice(0, -5), true);
  }
  return "default";
}
async function inputToken(stdin: boolean) {
  if (stdin) {
    if (process.stdin.isTTY) usage("请将受保护的密钥文件重定向到标准输入");
    return (await Bun.stdin.text()).trim();
  }
  if (!process.stdin.isTTY) usage("非交互登录需要 --token-stdin");
  process.stderr.write("API 密钥（隐藏输入） ");
  const input = process.stdin;
  input.setRawMode(true);
  try {
    return await new Promise<string>((resolve, reject) => {
      let text = "";
      function receive(chunk: Buffer) {
        for (const c of chunk.toString()) {
          if (c === "\r" || c === "\n" || c === "\u0003" || c === "\u0004") {
            input.off("data", receive);
            if (c === "\r" || c === "\n") resolve(text.trim());
            else reject(new Failure(3, "CANCELLED", "已取消登录"));
            return;
          }
          if (c === "\u007f" || c === "\b") text = text.slice(0, -1);
          else text += c;
        }
      }
      input.on("data", receive);
    });
  } finally {
    input.setRawMode(false);
    input.pause();
    process.stderr.write("\n");
  }
}
export function client(credentials: Credentials) {
  const server = origin(credentials.server);
  return async function request<T>(
    path: string,
    method = "GET",
    body?: unknown,
    revision?: string,
  ): Promise<T> {
    const writing =
      method !== "GET" &&
      !path.endsWith("/preview") &&
      !path.startsWith("sources/probe?");
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await fetch(server + "/api/" + path, {
          method,
          redirect: "error",
          headers: {
            authorization: "Bearer " + credentials.token,
            "content-type": "application/json",
            ...(revision ? { "if-match": revision } : {}),
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(method === "GET" ? 15000 : 60000),
        });
      } catch {
        if (method === "GET" && !attempt) continue;
        throw new Failure(
          writing ? 8 : 5,
          writing ? "UNCERTAIN" : "NETWORK",
          "请求未完成，请核对实例和操作结果",
        );
      }
      const status = response.status;
      if (status === 401) throw new Failure(3, "LOGIN_REQUIRED", "请重新登录");
      if (status === 403)
        throw new Failure(4, "FORBIDDEN", "账号或密钥无权执行此操作");
      if (status === 412 || status === 428)
        throw new Failure(7, "CONFLICT", "配置已变化，请重新预览");
      if (status === 400 && path.startsWith("sources/probe?")) {
        const failure = probeFailure.safeParse(
          await response.json().catch(() => null),
        );
        if (failure.success)
          throw new Failure(
            7,
            "PROBE_FAILED",
            "预检失败，未修改来源",
            failure.data,
          );
      }
      if (
        status === 409 &&
        (path.startsWith("sources/probe?") ||
          (method === "PUT" && path.startsWith("sources/")))
      )
        throw new Failure(7, "REVISION_CONFLICT", "来源已更新，请重新查询");
      if (status === 409)
        throw new Failure(
          7,
          "RESOURCE_CONFLICT",
          path.startsWith("sources/")
            ? "刷新失败，保留原有节点"
            : "来源已变化，请重新选择节点",
        );
      if (status === 400) usage("服务端拒绝参数，请核对输入");
      if (status >= 500 && method === "GET" && !attempt) continue;
      if (!response.ok)
        throw new Failure(
          writing && status >= 500 ? 8 : 5,
          "HTTP_" + status,
          "服务请求失败",
        );
      try {
        return (await response.json()) as T;
      } catch {
        throw new Failure(writing ? 8 : 5, "BAD_RESPONSE", "服务响应格式错误");
      }
    }
  };
}
export type RequestApi = ReturnType<typeof client>;
async function identity(request: RequestApi): Promise<Identity> {
  try {
    const info = await request<Identity>("capabilities");
    if (info.protocol !== 1 || !Array.isArray(info.operations))
      throw new Failure(6, "UNSUPPORTED", "服务端协议不兼容");
    return info;
  } catch (err) {
    if (
      !(err instanceof Failure) ||
      !["FORBIDDEN", "HTTP_404"].includes(err.code)
    )
      throw err;
    const { me } = await request<Workspace>("workspace");
    return {
      id: me.id,
      username: me.username,
      role: me.role,
      protocol: 0,
      operations: [
        "nodes list",
        "sources list",
        "sources show",
        "rules list",
        "rules check",
        "groups list",
      ],
    };
  }
}
export async function connect(profile: string, login?: Record<string, string>) {
  const file = join(profiles, profile + ".json");
  let credentials: Credentials;
  let saved: Session | undefined;
  if (login) {
    const server = origin(login.server);
    const token = await inputToken(!!login["token-stdin"]);
    if (!token || /\s/.test(token)) usage("需要有效的 API 密钥");
    credentials = { server, token };
  } else {
    if (!existsSync(file))
      throw new Failure(
        3,
        "LOGIN_REQUIRED",
        "请先运行 sub-egress login --server ORIGIN",
      );
    saved = read<Session>(file);
    credentials = saved;
  }
  const request = client(credentials);
  const info = await identity(request);
  if (!Number.isSafeInteger(info.id) || (saved && info.id !== saved.id))
    throw new Failure(3, "ACCOUNT_CHANGED", "实例账号不匹配，请重新登录");
  const { version } = await request<{ version: string }>("version");
  if (login) {
    privateDirectory(profiles);
    save(file, JSON.stringify({ ...credentials, id: info.id }));
  }
  const { id, username, role, protocol } = info;
  const operations = names.filter(
    (n) =>
      info.operations.includes(n) &&
      !["offline", "session"].includes(commands[n].policy),
  );
  return {
    request,
    account: {
      server: credentials.server,
      profile,
      id,
      username,
      role,
      protocol,
      version,
      operations,
    },
  };
}
export function logout(profile: string) {
  const file = join(profiles, profile + ".json");
  if (existsSync(file)) {
    unlinkSync(file);
    if (existsSync(file)) throw new Failure(5, "LOGOUT_FAILED", "解绑失败");
  }
  return { profile, local: true };
}
