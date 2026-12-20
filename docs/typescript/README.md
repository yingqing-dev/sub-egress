# TypeScript 开发与生产运行

工作区使用 Bun Workspaces，前端、后端与共享包均为 TypeScript。

```sh
bun install --frozen-lockfile
bun run build
bun run dev
```

使用 Bun 1.5.0。`bun run dev:ui` 启动 SQLite 开发沙箱和 Vite 热更新（http://127.0.0.1:5173），后端为回环 8100。`bun run dev` 保留 PG 沙箱与已构建页面（http://127.0.0.1:8100），两个入口不要同时运行。修改后端后重启本地进程。`bun run test` 对真实 SQLite 文件和独立的临时 PostgreSQL Schema 验证共享业务契约。

## 生产运行

根 `Dockerfile` 从源码构建前端，由 Bun 直接执行 `apps/api/src/production.ts`，监听 `8000`。生产环境不使用 `bun run dev`，不创建演示账号，也不读取本地开发凭据。

- 新装 Mac 和 Docker 未提供数据库配置时默认 SQLite，详见[快速开始、分享和备份](../../README.md)。`bun run build:aot` 后可用 `DATA_DIR="$(mktemp -d)" PORT=8200 ./dist/sub-egress` 模拟全新安装，不要指向开发沙箱。首建成功后默认关闭注册。
- 以下为 PostgreSQL 路径：`PUBLIC_ORIGIN` 必须为不带末尾斜杠的 HTTPS 源站地址。反向代理保留原 Host、路径与查询参数，并禁用含订阅令牌的访问日志。`/health` 检查数据库连接。
- `DATABASE_URL` 指向独立的 PostgreSQL 数据库，启动前用 `importSnapshot` 导入一致性快照。原库与新库不双写，切换前需核对用户、授权、令牌和订阅配置的增量变化。
- 沿用 `OIDC_ISSUER`、`OIDC_CLIENT_ID`、`OIDC_CLIENT_SECRET`、`GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET`，回调路径为 `/api/auth/{oidc|github}/callback`。可选 `GITHUB_PROXY` 和 `SUBSCRIPTION_SYNC_PROXY`。通过部署平台注入凭据，不写入镜像。
- `PREVIEW=1` 仅关闭定时任务，不禁止写入。正式接管前移除此变量。新旧服务的浏览器会话不共享，管理后台需要重新登录，设备订阅不依赖浏览器会话。

## 本地数据库与环境

- 开发和测试需要独立的 PostgreSQL 18 数据库。将 `127.0.0.1:15432` 指向开发实例，数据库和角色均为 `sub_egress_dev`，角色需要创建 Schema 的权限。通过 `SUB_EGRESS_DEV_PASSWORD` 提供密码。
- 本地服务默认使用 `sandbox` Schema，可用 `SUB_EGRESS_DEV_SCHEMA` 显式选择已有开发 Schema。旧库迁移应从只读快照导入，保留订阅令牌、账号、认证凭据、订阅源、节点、配额、测活结果、个人规则与平台设置。通过 `archive_rows` 保留已撤销的 API 密钥和未映射设置等历史记录。
- 本地仍默认由 `admin` 免密进入；迁移的密码哈希可以在输入原密码时继续验证，通行密钥公钥已转换为 SimpleWebAuthn 使用的 COSE 格式。
- OIDC/GitHub 的本地客户端配置保存在被忽略的 `.git/local-dev/oauth.json`，权限为仅当前用户可读写；客户端密钥不进入仓库或日志。原通行密钥绑定在生产域名，本地 `127.0.0.1` 不能直接使用该 RP ID 完成 WebAuthn 登录；第三方登录的本地回调也取决于提供商是否登记了本地地址。
- 迁移时自动同步间隔设为 120 分钟，自动测活间隔设为 5 分钟，客户端更新时间间隔沿用原设置。可在“全局设置”中调整。
- 本地入口只监听 IPv4 回环地址并校验 Host 与 Origin，禁止直接部署。设置 `LOCAL_LOGIN=required` 可关闭免密登录。

数据库表定义在 `packages/database/src/index.ts`：

| 表            | 内容                                             |
| ------------- | ------------------------------------------------ |
| `accounts`    | 账号、订阅令牌、角色、主题与个人分流配置         |
| `feeds`       | 订阅源、节点数组、授权、配额、同步状态与测活结果 |
| `globals`     | 平台默认规则与后台任务配置                       |
| `credentials` | 会话、API 密钥与通行密钥凭据                     |

`packages/database/src/import.ts` 负责从单一时点快照写入空库。运行表只暴露有效数据，`archive_rows` 原样保留每一行历史数据。不要在已有业务数据的 Schema 上重复导入。

## 订阅兼容

设备订阅入口仍是 `/c/{token}`。旧订阅令牌、个人来源隔离、启用状态、流量响应头与 `HEAD` 均保留。

- Clash、FlClash 与 Stash 输出 YAML，包含主/副出站、手动节点、来源组、地区选择器、动态低延迟组与精选高级组。
- Stash 会移除不兼容字段并处理内嵌 Tailscale 的主机名。
- Sing-box 输出独立出站、地区组、动态组与路由规则。
- Base64 格式输出节点 URI。
- 默认配置不包含内嵌 Tailscale。Clash 系客户端通过 `include_tailscale=1` 启用，使用 `ts_hostname` 覆盖主机名。

真实节点配置与订阅令牌不得写入仓库、终端输出或文档。

## 目录与验证

- `apps/api`：Hono API、认证、订阅生成、后台同步与测活。
- `apps/web`：Vue、Pinia、Vue Query、Reka UI 与 Tailwind 前端。
- `packages/builders`：Clash/Stash、Sing-box、Base64 生成与规则编译。
- `packages/parsers`：Clash YAML、Sing-box JSON、URI 与 Base64 解析。
- `packages/database`：Drizzle 表结构、连接与一次性旧库快照导入。
- `packages/ui`：共享 Reka UI 组件。

构建检查包含 `vue-tsc --noEmit`。生产切换后已通过历史链接、Mihomo 与 Sing-box 内核检查。空节点配置使用内核内置 DIRECT，不重复声明同名节点。Sing-box 的本地混合端口保持 7890，未启用内嵌 Tailnet 时对应占位规则回落到直连。第三方授权入口、回调地址和 Passkey RP ID 已核对，未执行真人授权和签名。
