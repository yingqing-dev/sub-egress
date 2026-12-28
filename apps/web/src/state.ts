import { defineStore } from "pinia";
import { useQuery, useMutation, useQueryClient } from "@tanstack/vue-query";
import { workspace } from "@egress/contracts";
import { z } from "zod";
import {
  House,
  MonitorSmartphone,
  Activity,
  Layers,
  Server,
  Route,
  Users,
  Boxes,
  SlidersHorizontal,
  ShieldCheck,
} from "@lucide/vue";
export const pages = [
  ["/", "概览", House, "工作台"],
  ["/devices", "设备订阅", MonitorSmartphone],
  ["/diagnosis", "诊断", Activity],
  ["/sources", "订阅源", Layers, "资源管理"],
  ["/nodes", "节点", Server],
  ["/rules", "分流策略", Route],
  ["/admin/users", "用户管理", Users, "平台管理"],
  ["/admin/sources", "共享数据源", Boxes],
  ["/admin/rules", "全局设置", SlidersHorizontal],
  ["/security/profile", "个人账号", ShieldCheck, "账户"],
] as const;
export const securityTabs = [
  ["profile", "个人资料"],
  ["tokens", "订阅与访问令牌"],
  ["password", "密码"],
  ["passkeys", "通行密钥"],
  ["oauth", "第三方登录"],
] as const;
import { shallowRef } from "vue";
export const loginTicket = shallowRef("");
export function useOptions() {
  return useQuery({
    queryKey: ["auth-options"],
    queryFn: async () =>
      z
        .object({
          local: z.boolean(),
          setup: z.boolean().default(false),
          registration: z.boolean(),
          oidc: z.boolean(),
          github: z.boolean(),
        })
        .parse(await request("auth/options")),
  });
}
export async function logout() {
  await request("auth/logout", "POST");
  sessionStorage.removeItem("loginReturn");
  location.replace("/login");
}
export function cloneValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
export const useUI = defineStore("ui", {
  state: () => ({
    compact: false,
  }),
});
export function passkeyError(error: unknown) {
  if (error instanceof Error && "status" in error) return error.message;
  if (error instanceof Error && error.name === "NotAllowedError")
    return "设备未完成验证，可能已取消、超时或没有匹配的通行密钥。";
  if (error instanceof Error && error.name === "InvalidStateError")
    return "设备上可能已有该通行密钥，请检查后重试。";
  if (error instanceof Error && error.name === "SecurityError")
    return "浏览器拒绝了验证请求，请检查当前网站地址。";
  return "未能完成通行密钥操作，请检查网络和浏览器支持后重试。";
}
export async function request(
  path: string,
  method = "GET",
  body?: unknown,
  revision?: string,
): Promise<unknown> {
  const r = await fetch("/api/" + path, {
    method,
    body: JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      ...(revision ? { "If-Match": revision } : {}),
    },
  });
  if (!r.ok) {
    const id =
      path.startsWith("auth/passkey/") && r.headers.get("X-Request-Id");
    const message =
      id && /^[0-9a-f-]{36}$/.test(id)
        ? `${await r.text()}（排查编号：${id.slice(0, 8)}）`
        : r.status < 500
          ? await r.text()
          : "请求处理失败";
    throw Object.assign(Error(message), { status: r.status });
  }
  return r.json();
}
export function useWorkspace() {
  return useQuery({
    queryKey: ["workspace"],
    queryFn: async () => workspace.parse(await request("workspace")),
    staleTime: 60000,
    retry: false,
  });
}
export function useSave() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      path,
      method,
      data,
      revision,
    }: {
      path: string;
      method?: string;
      data: unknown;
      revision?: string;
    }) => request(path, method ?? "PUT", data, revision),
    onSuccess: () => client.invalidateQueries({ queryKey: ["workspace"] }),
  });
}
