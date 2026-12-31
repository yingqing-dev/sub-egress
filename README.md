# sub-egress

将共享和个人订阅源汇总为设备配置。用户用同一个 `/c/{token}` 地址刷新订阅，服务按账号授权、启用状态和分流规则生成 Clash、FlClash、Stash、Sing-box 或 Base64 输出。

## CLI 与 Agent Skill

两种发行包都安装为 `sub-egress`，支持同路径互换。已有实例选 `cli`，需要本机运行服务选 `full`。macOS ARM64 和 Linux x64 支持两种发行包，Windows x64 提供纯 CLI。完整版无参数启动服务，纯 CLI 无参数显示帮助。

从 [发布页](https://github.com/yingqing-dev/sub-egress/releases) 选取含安装脚本和对应平台清单的版本。使用本地构建产物时，在仓库根目录执行以下命令。

```sh
bun install --frozen-lockfile
bun run build:packages
bash scripts/install.sh --from dist/release --edition cli
~/.local/bin/sub-egress version
~/.local/bin/sub-egress skill status
```

在线安装时从发布页下载 `install.sh`，在下载目录执行 `bash install.sh --edition cli`。Windows 执行 `.\install.ps1`，默认安装到 `$env:LOCALAPPDATA\sub-egress`。安装器校验 SHA-256，默认同步到 `~/.agents/skills/sub-egress`。使用绝对路径或将安装目录加入 PATH，并重载 Agent 技能。工作台「接口文档 → CLI 与 Agent Skill」提供可复制的安装指引。

在「个人账号 → 订阅与访问令牌」创建个人访问令牌，在终端隐藏输入。将下方源站替换为自己的管理地址。多个实例用 `--profile NAME` 指定。

```sh
sub-egress login --server https://example.org
sub-egress status
sub-egress capabilities
sub-egress nodes list --region TW
sub-egress rules check example.org
sub-egress regions enable TW
sub-egress subscription inspect --target clash
```

`regions enable` 和 `regions disable` 修改平台设置。退出码 10 表示生成预览，核对影响后执行返回的 `nextCommand`。默认输出 JSON。详见 [命令与升级指南](docs/cli-skill/usage.md)。

## 2.12.0 快速开始

系统 Tailscale 与 TUN 同时开启时，若内网代理节点连接超时，可在设备页填写实际网卡名，例如 `?target=flclash&ts_interface=utun0`。仅 Clash 系配置中 `100.64.0.0/10` 范围内的节点会指定该网卡。在 macOS 浏览器中选择 FlClash 时，设备页预填 `utun0`，其他环境默认留空。预填值不代表实际检测结果，可修改或清空。未传 `ts_interface` 的订阅保持原配置。

**从 2.1 升级**：先备份数据库，停用旧实例，再一起更新前后端。首次启动会将已有订阅地址转换为带格式的链接，SQLite 升至版本 2。回退需恢复升级前的数据库和对应版本。已有设备订阅链接不变。

每个订阅源可添加 1–8 条链接，逐条选择 Clash、Sing-box、Base64、SOCKS5 或自动识别。前三种及自动识别使用 HTTPS，SOCKS5 使用带端口的 `socks5://` 链接。管理 API 的创建和预检请求改用 `links: [{ "format": "clash", "url": "https://example.org/subscribe" }]`，不再接受 `content` 原文。编辑链接时还需提交工作台返回的 `revision`。

**Docker 新装**：在仓库根目录运行 `docker compose up -d --build`，无需 `.env` 或数据库服务。浏览器访问 `http://127.0.0.1:8000`，执行 `docker compose exec sub-egress cat /app/data/setup-code` 获取一次性配对码。有效期 15 分钟，过期后在未初始化状态下重启服务获取新码。不要把配对码发到聊天或日志。容器以普通用户运行，命名卷 `sub-egress-data` 持久化 `/app/data`；不要用 `down -v` 升级。

**Mac Apple Silicon**：在终端进入下载目录，核对 `shasum -a 256 -c sub-egress-darwin-arm64.sha256`，按需 `chmod +x sub-egress-darwin-arm64`，运行 `./sub-egress-darwin-arm64`。自动打开浏览器，首次设置无需手填配对码。使用 `--no-open` 可手动访问上述地址，从 `~/Library/Application Support/Sub-Egress/setup-code` 读取配对码。可用 `DATA_DIR` 指向独立绝对路径，`PORT` 更改本机端口。关闭网页不会退出服务，在终端按 Ctrl+C 停止。当前是命令行程序，不是经过开发者公证的 App。

创建管理员 → 添加个人订阅源 → 检查并保存 → 设备订阅 → 选择客户端并复制链接。手机上的 `127.0.0.1` 不指向电脑。跨设备请在设备订阅中选择指定网卡和独立端口，或使用已有 HTTPS 反代。分享端口只提供 `GET/HEAD /c/:token`，不提供管理页面。Docker 网卡属于容器网络，需另行映射分享端口并设置可达的外部 HTTPS 地址。公网不要直接暴露管理端口或明文令牌。分享给他人请创建单独成员并授权来源。

SQLite 仅适用于单实例本地文件系统。停服后备份整个数据目录（含 `provider`、数据库及可能的 WAL 文件），在独立目录恢复验证后再替换。不要在线复制单个主文件或使用网络共享盘。2.0 无法直接读取 SQLite。已记录的数据库类型不允许静默切换；如果整个目录和配置都丢失，则无法区分新装和旧部署。

## 开发和测试

**只调 Web UI**：`bun install --frozen-lockfile` 后运行 `bun run dev:ui`，访问 `http://127.0.0.1:5173`。自动启动 API 和 Vite，使用 `data/dev-ui/` 示例库，修改 Vue/CSS 即时生效，无需 PG、Docker 或重编二进制。开发入口免密，禁止对外暴露。正式首装请另用空 `DATA_DIR` 验证。

使用 Bun 1.5.0（可通过 `mise install` 安装项目指定版本）和 PostgreSQL 18。在 `127.0.0.1:15432` 提供独立开发库 `sub_egress_dev`，同名角色需要创建 Schema 的权限。通过环境变量 `SUB_EGRESS_DEV_PASSWORD` 提供密码，不要连接生产库。

```sh
bun install --frozen-lockfile
bun run build
bun run test
bun run dev
```

访问 `http://127.0.0.1:8100`。开发入口只监听回环地址，在空的 `sandbox` Schema 中创建示例账号和节点，默认免密进入。不要将开发入口放在公网反向代理后。测试使用独立的临时 Schema。

## 现有 PostgreSQL 部署

保留现有 `DATABASE_URL`、HTTPS `PUBLIC_ORIGIN` 和凭据，不迁库、不重发订阅链接。建议显式设置 `DB_PROVIDER=postgres` 防止部署环境配置丢失。PG 必须已有账号，不开放首管理员创建。PG 连接失败不会回落到 SQLite。2.0 以前的旧库请先阅读[数据库和运行说明](docs/typescript/README.md)。

1. 以 `.env.example` 为模板在本地创建 `.env`，设置 `DATABASE_URL` 和不带末尾斜杠的 `PUBLIC_ORIGIN`。后者必须是 HTTPS 地址。
2. 运行 `docker compose up -d --build`。默认绑定 `127.0.0.1:8000`，通过 `GET /health` 检查数据库连接。
3. 反向代理保留原 Host、路径和查询参数，不记录带令牌的请求地址。保持域名与订阅令牌不变，设备无需重新订阅。

Kubernetes 部署示例见 [k8s/deployment.yaml](k8s/deployment.yaml)。将镜像改为已构建并可拉取的版本，按 [Secret 模板](k8s/secret.example.yaml) 通过部署平台提供配置。示例使用 ClusterIP，不会自动配置公网入口。

## 单文件交付（可选）

在 Mac arm64 使用 Bun 1.5.0 执行 `bun install --frozen-lockfile`、`bun run build:aot`，得到 `dist/sub-egress`，再用 `bun run check:sqlite` 验证首装和重启。程序内嵌 Vue 和 SQLite，无需另装 Bun 或复制源码。使用 PG 时通过进程环境传入配置。

GitHub 的 `Standalone binaries` 工作流在 Ubuntu 上使用 `bun build --compile --target` 交叉编译各平台发行包。发布 Release 时仅补齐缺失附件，保留已上传的原生包。原生 AOT 由自有宿主机在对应标签上构建和验收，同步更新对应二进制、清单和校验文件。Docker 直接运行源码。

## 代码导航

| 路径 | 职责 |
| --- | --- |
| [apps/cli](apps/cli/src) | HTTP 管理客户端、[Agent Skill](apps/cli/skills/sub-egress/SKILL.md) 与发行包更新 |
| [apps/api](apps/api/src) | Hono API、认证、订阅分发、同步与测活 |
| [apps/web](apps/web/src) | Vue 工作台、设备订阅与管理界面 |
| [packages](packages) | 协议解析、配置生成、契约、数据库和共享组件 |
| [docs](docs) | [策略组关系](docs/clash-group-dag.md)、[订阅兼容性](docs/订阅格式与兼容性.md)、[项目沿革](docs/history.md) |

历史版本见 [CHANGELOG](CHANGELOG.md)。许可证：[MIT](LICENSE)。
