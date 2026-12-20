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
  ["/security/tokens", "账号安全", ShieldCheck, "账户"],
] as const;
export const securityTabs = [
  ["tokens", "订阅与 API 密钥"],
  ["password", "密码"],
  ["passkeys", "通行密钥"],
  ["oauth", "第三方登录"],
] as const;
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
  location.replace("/");
}
export function cloneValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
export const useUI = defineStore("ui", {
  state: () => ({
    dark: localStorage.getItem("mode") === "dark",
    compact: false,
  }),
});
export async function request(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<unknown> {
  const r = await fetch("/api/" + path, {
    method,
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
  if (!r.ok)
    throw Object.assign(
      Error(r.status < 500 ? await r.text() : "请求处理失败"),
      { status: r.status },
    );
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
    }: {
      path: string;
      method?: string;
      data: unknown;
    }) => request(path, method ?? "PUT", data),
    onSuccess: () => client.invalidateQueries({ queryKey: ["workspace"] }),
  });
}
