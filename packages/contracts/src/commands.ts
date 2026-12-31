type Policy = "offline" | "session" | "read" | "action" | "platform";
function command(policy: Policy, summary: string, args = "") {
  return { policy, summary, args };
}
export const commands = {
  version: command("offline", "版本、发行包与平台"),
  doctor: command("offline", "只读检查 CLI 入口、目录权限与默认 Skill"),
  serve: command("offline", "启动本机服务（full）", "[--no-open]"),
  "skill install": command(
    "offline",
    "安装随包 Skill",
    "[--dir PATH | --target NAME | --all --force] [--force]",
  ),
  "skill status": command(
    "offline",
    "检查随包文件与安装状态",
    "[--dir PATH | --target NAME]",
  ),
  "skill uninstall": command(
    "offline",
    "卸载受管 Skill 目录",
    "[--dir PATH | --target NAME]",
  ),
  "skill dump": command("offline", "输出 Skill 主文件"),
  update: command(
    "offline",
    "升级或切换发行包",
    "[--edition cli|full] [--from DIR]",
  ),
  "update check": command(
    "offline",
    "检查可用发行包",
    "[--edition cli|full] [--from DIR]",
  ),
  login: command(
    "session",
    "使用 API 密钥绑定实例",
    "--server ORIGIN [--token-stdin]",
  ),
  logout: command("session", "解除本地绑定"),
  status: command("session", "核对当前账号与实例"),
  capabilities: command("session", "当前账号的可用操作"),
  "sources list": command("read", "列出可见来源"),
  "sources show": command("read", "查看单个来源", "ID"),
  "sources set-mode": command(
    "action",
    "设置下载策略",
    "ID direct-first|proxy-first|proxy-only|direct-only",
  ),
  "sources set-code": command("action", "设置来源编码", "ID CODE"),
  "sources probe": command("action", "预检已保存的来源，不保存结果", "ID"),
  "sources history": command(
    "read",
    "查询刷新记录",
    "ID [--request-id UUID] [--limit N] [--offset N]",
  ),
  "sources refresh": command("action", "刷新一个远程来源", "ID"),
  "nodes list": command("read", "列出可见节点", "[--region CODE]"),
  "nodes ping": command(
    "action",
    "测活一个节点",
    "--feed ID --index N [--revision N]",
  ),
  "groups list": command("read", "个人策略组与默认目标"),
  "rules list": command("read", "查看已编译分流规则"),
  "rules check": command("read", "预测规则命中", "DOMAIN|IP"),
  "regions list": command("read", "平台设置与当前账号节点数"),
  "regions enable": command(
    "platform",
    "启用地区选择器",
    "CODE [--confirm PLAN]",
  ),
  "regions disable": command(
    "platform",
    "关闭地区选择器",
    "CODE [--confirm PLAN]",
  ),
  "subscription inspect": command(
    "read",
    "检查当前账号订阅组",
    "[--target clash|flclash|stash|sing-box|base64]",
  ),
  "providers list": command("read", "查看供应商分组开关"),
  "providers enable": command("platform", "开启平台供应商分组"),
  "providers disable": command("platform", "关闭平台供应商分组"),
  "providers account": command(
    "action",
    "设置当前账号的供应商分组",
    "MODE",
  ),
  "settings list": command("read", "查看平台与当前账号的生成设置"),
  "settings target": command("platform", "设置默认输出格式", "FORMAT"),
  "settings interval": command("platform", "设置订阅更新间隔小时数", "HOURS"),
  "settings registration": command("platform", "开关自助注册", "MODE"),
  "settings sync": command("platform", "设置上游同步间隔分钟数", "MINUTES"),
  "settings ping": command("platform", "设置自动测活间隔分钟数", "MINUTES"),
  "relay list": command("read", "查看跳板大区、目标大区、动态全局和手工选择开关"),
  "relay hops": command("platform", "设置跳板大区", "LIST"),
  "relay targets": command("platform", "设置目标大区", "LIST"),
  "relay global": command("platform", "开关动态全局测速组", "MODE"),
  "relay premium": command("platform", "开关精选高级中的目标跳板组", "MODE"),
  "relay manual": command("platform", "开关平台目标跳板组手工选择", "MODE"),
  "relay account": command("action", "设置当前账号的目标跳板组选择方式", "MODE"),
  "flags list": command("read", "查看策略组和节点名称中的国旗开关"),
  "flags groups": command("platform", "开关策略组名称中的国旗", "MODE"),
  "flags nodes": command("platform", "开关节点名称中的国旗", "MODE"),
};
export type Command = keyof typeof commands;
export const commandNames = Object.keys(commands) as Command[];
