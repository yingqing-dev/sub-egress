# sub-egress 2.1.0｜开箱即用与第一条订阅

**2.1.0 实施基线。** 基线 `main` 的 `3c79b43`（2.0.0）。本案替代内置 PostgreSQL、Swift 与 DMG 草案。新装 Docker 和 Mac 默认 SQLite，原 PostgreSQL 部署不迁库。开发验证不含线上变更。

## 一、交付范围

新用户不安装数据库、不配置域名就能走通：**启动 → 创建管理员 → 添加来源 → 生成订阅 → 客户端导入 → 重启后继续使用**。已有 PostgreSQL 用户原地升级，不搬库、不换链接。

- 参考本地 Pocket ID 3.2.0：`backend/frontend/frontend_included.go` 内嵌 Web 前端并引导初始设置；`backend/internal/common/env_config.go` 默认 SQLite、外部 PG 可选；`backend/internal/usersignup/service.go` 在事务里再次检查首管理员资格。实际 SSO 部署为 SQLite 数据卷加回环监听、外部 HTTPS 反代。借鉴其用户流程，不照搬认证策略或多平台构建。
- [Pocket ID v3.2.0](https://github.com/pocket-id/pocket-id/releases/tag/v3.2.0) 的 Mac 附件为裸可执行文件，没有 DMG 或 PKG。建议本版只交付 `sub-egress-darwin-arm64` 与 SHA-256，沿用 Vue 内嵌 Bun AOT；**终端启动，自动打开默认浏览器**。裸文件可能需补执行位，签名和 Gatekeeper 仍需验证，不能等同于保证 Finder 双击即用。
- 不做 DMG、`.app`、菜单栏、Windows、Intel Mac、PG 子进程、PGlite、第二套 UI、穿透服务、自动更新、跨库搬迁和在线切库。建议将[独立包工作流](../../.github/workflows/aot.yml)的本版发布范围收窄为 Mac arm64，不改历史 Release。现有 Docker 源码镜像、K3s 和外部 PG 继续兼容，不扩展平台。

## 二、数据库及部署边界

| 需求 | 选择 | 原因 |
| --- | --- | --- |
| Mac 自用，或多人通过手机、电脑访问同一服务 | 一个 Bun 实例 + 一个本地 SQLite 主文件 | 用户按账号和权限隔离，客户端走 HTTP(S)，不接触数据库文件 |
| 同机独立运行多个不同服务 | 每个服务独立文件和目录 | 不耦合表名、迁移、备份和写锁。一个文件可有多张表，但没有 PG 式多个独立数据库、角色或 Schema |
| 同机多个进程读写同一文件 | SQLite 技术上支持；本项目只支持一个长期运行的服务实例 | 同一数据库同一时刻只有一个写事务，且两个调度器会重复刷新。采用进程级独占锁，第二次启动提示已有实例 |
| 跨主机、远程 SQL 客户端、多个副本共享数据 | 外部 PostgreSQL | SQLite 不提供原生网络数据库服务。禁止把 WAL 活库放在 SMB、NFS、云同步或共享卷上供多机打开；PG 多副本仍需单一调度负责人 |

SQLite 支持 `ATTACH DATABASE` 临时在一个连接下访问其他文件，本项目不需要它，也不按用户拆库。SQLite 内置于程序，**持久数据外置**；WAL 模式运行时可能出现 `-wal`、`-shm`，不是只有一个运行时文件。参考 [SQLite 适用场景](https://sqlite.org/whentouse.html)、[WAL](https://sqlite.org/wal.html)、[ATTACH](https://sqlite.org/lang_attach.html)。

### 启动决策

1. [生产入口](../../apps/api/src/production.ts)按配置选库，不按是否容器化选库。[Compose](../../docker-compose.yml) 新装使用命名卷挂载 `/app/data`，容器内由 bun 用户写入，宿主仅发布 `127.0.0.1:${PORT:-8000}`。浏览器按宿主端口校验 Host 和 Origin。Docker 不打开浏览器，首次授权通过容器内命令读取，不打印到容器日志。保留原 HTTPS + PG 配置和 [K3s](../../k8s/deployment.yaml) 的 PG 契约；旧部署升级前核对环境变量，建议显式固定 `DB_PROVIDER=postgres`。没有持久卷标记且全部配置遗失的旧容器与新装无法自动区分。
2. 独立程序首次启动、无服务器配置时默认 SQLite，监听 `127.0.0.1:8000`。默认数据目录 `~/Library/Application Support/Sub-Egress/`，可通过 `DATA_DIR` 覆盖；不随当前目录变化。库名 `sub-egress.db`。目录仅当前用户访问，数据库、辅助文件和备份不随程序替换。
3. 配置有效 `DATABASE_URL` 时选 PG，沿用 HTTPS `PUBLIC_ORIGIN`、回调及既有账号。可显式指定 `DB_PROVIDER=sqlite|postgres`，冲突、空连接串、未知值、只提供旧服务器源站却缺 PG 地址、指定 PG 却连接失败，一律报错，不建备用库。数据库密码不落日志或前端。
4. 已选择过 PG 的独立实例记录非敏感模式标记；配置丢失时提示恢复。已初始化 SQLite 库缺失、目录不可写、迁移失败、版本过高、数据库损坏均停止并给出处理办法，不覆盖原件。整个数据目录被删除与全新安装不能仅凭程序区分，文档明确说明。切换新目录不是迁移数据。
5. [开发入口](../../apps/api/src/local.ts)保持独立。运行版不调用 `seed()`，不使用 `localUser`，不读取开发密钥。端口占用不自动跳到陌生服务；先验证自己已就绪再打开浏览器，支持 `--no-open`。退出先停接单及调度、等待在途任务，再关库。关闭网页不等于停止服务。

## 三、实现边界与风险

现有 [数据库模块](../../packages/database/src/index.ts) 使用 `pgTable`、`serial`、JSONB、PG 专属 SQL；`DB` 类型绑定 Bun.SQL。不能简单改一条连接字符串。目标是一套业务规则、两套最小数据库实现。

1. 在 `packages/database/src/` 分离 `postgres/` 与 `sqlite/` 的表和版本化迁移。PG 沿用 `drizzle-orm/bun-sql`；SQLite 使用 `bun:sqlite` 和 `drizzle-orm/bun-sqlite`。不引入额外数据库服务或通用 ORM 框架。
2. 按账号与凭据、订阅源、平台配置提取实际使用的数据操作，返回共享业务记录。先隔离现有 PG 路径并通过原测试，再接 SQLite。避免路由根据数据库类型分支，不通过 `any` 将 SQLite 强转为 PG。
3. [API](../../apps/api/src/api.ts)、[认证](../../apps/api/src/auth.ts)、[Passkey](../../apps/api/src/passkeys.ts)、[第三方登录](../../apps/api/src/external.ts)、[来源与调度](../../apps/api/src/resources.ts)不再直接依赖 PG 表对象。认证、授权规则、解析、策略编译及订阅生成只维护一份。
4. [旧快照导入](../../packages/database/src/import.ts)及 `archive_rows` 保持 PG 专用。既有 PG 不重新初始化、不改 ID、不重发令牌、不双写；新 SQLite 只创建业务所需表和迁移状态。若需改变既有 PG 数据模型，先单独报告。

| 核心问题 | 实现与验收 |
| --- | --- |
| `accounts`、`credentials` | 唯一索引、外键级联、角色、布尔和 UTC 日期保持相同语义。历史 PBKDF2、Argon2、会话、API Key、Passkey 的格式不改；明确 ID 不复用策略 |
| `feeds` 可见性 | PG 保留 `@> jsonb_build_array`；SQLite 用 JSON 文本及 `json_each` 精确匹配数值 ID。覆盖 `NULL`、空数组、数字与字符串、个人关闭、软删除、管理员视图。不能用字符串包含代替授权 |
| 测活和同步 | PG 保留 JSONB 合并；SQLite 验证 `json_patch` 或短事务合并，保留 `revision` 条件。并发测活不丢键，旧刷新不能覆盖新编辑 |
| `globals` | 共用默认值，首次写入，升级不重置。初始管理员状态独立于普通注册开关 |
| 事务与锁 | PG 删除凭据使用 `FOR UPDATE`；SQLite 对“检查并修改”使用短同步写事务，必要时 `BEGIN IMMEDIATE`。不能在同步事务中 `await`。哈希、下载、测活放到事务外。验证并发删除不会删掉最后一种登录方式 |
| 持久化与性能 | 每连接开启外键，WAL、有限锁等待和明确冲突提示。真实文件测试重开和 WAL 恢复。用典型来源和 5,000 节点检验同步、事件循环延迟、订阅耗时、内存与锁等待；实测有瓶颈再考虑 Worker |

## 四、优先打磨的使用流程

### 1. 首次启动、登录与恢复

- [App.vue](../../apps/web/src/App.vue)、[路由](../../apps/web/src/main.ts)、[登录页](../../apps/web/src/Login.vue)先请求最小初始化状态。待设置进入 `/setup`；已设置正常登录；服务不可达或库异常显示修复信息，不当作新装。已登录用户直接到原工作台。
- 仅明确新装的本机 SQLite 开放首管理员创建。一个页面：用户名、密码、确认密码、“创建并进入工作台”。复用现有密码校验，默认关闭普通注册。空 PG 沿用原有要求，不在公开地址允许抢注。
- 限回环、精确 Host 和 Origin；生成短期一次性引导授权，自动打开浏览器时通过 fragment 交付后立即清除，浏览器无法拉起时可用仅本机显示的短期配对码。过期和重试受限，不进入查询串、持久日志或分享地址。
- 事务内复核未初始化和无账号，原子创建首管理员、随机令牌、设置与完成状态。并发仅一个成功；提交后登录失败转正常登录。已有用户被禁用、账号丢失不能重新抢注。初始化完成前不启动调度、不允许分享。

### 2. 第一条来源与订阅

| 页面 | 具体改动 | 验收结果 |
| --- | --- | --- |
| [概览](../../apps/web/src/OverviewPage.vue) | 空库突出“添加第一个订阅源”；全部停用、不可用和未授权分别给原因与下一步 | 不用先理解策略组；老用户不重复看到引导 |
| [来源](../../apps/web/src/Sources.vue) | 默认个人来源，沿用预检，支持 HTTPS 或粘贴配置。显示节点数、类型和可用配额，区分超时、解析错误和零节点 | 失败保留本次输入供修改，不落浏览器持久存储；禁止重复提交，保存后直达生成订阅 |
| [设备](../../apps/web/src/Devices.vue) | 先选客户端，预填标题，高级选项折叠；预览、复制、二维码、客户端唤起统一拼接链接 | 剪贴板失败可手动复制；无节点不误报；“已复制”不等于“已导入” |
| [成员](../../apps/web/src/Users.vue) | 沿用现有成员及共享授权。为他人使用时引导建成员、授权来源、复制该成员订阅，而不是分享管理员令牌 | 未授权来源不可见，禁用后原链接失效，恢复后无需重新导入 |

不另做强制多步向导或新手任务表。进度从实际账号、来源、可用节点判断。保留 `/c/{token}`、查询参数、历史别名、流量头、HEAD、更新时间、客户端格式及策略组名称。

### 3. 分享，不做网络基础设施

- 默认只允许本机。设备页明确说明“手机上的 127.0.0.1 指向手机自己”。跨设备使用时需要提供手机可以访问的服务地址。
- 管理员可开启一个独立订阅监听端口，选择指定本地网卡、虚拟局域网地址或仅回环供反代使用；可填用户自己的外部 HTTPS 源站。用户负责端口映射、证书、隧道或 Tailscale 成员权限。明文局域网需提示令牌风险，公网使用 HTTPS。
- 新增分享监听器只复用 `GET/HEAD /c/:token`，不挂载管理 API、初始化、登录、静态文件和 SPA。管理端仍只回环。端口冲突或网卡失效不能放宽为所有网卡。停止分享不重发令牌。已有 PG 服务器维持原反代契约。
- 保留 `/api/link` 相对路径，增加受控基址。链接和响应头不得从任意转发头生成，不把管理回环地址发给远程设备。Mac 休眠或退出后无法刷新须明确提示。外网连通性以第二台设备验证为准。

## 五、实施顺序和验收关口

| 阶段 | 工作与交付 | 粗估 |
| --- | --- | --- |
| M0 | 复测 2.0 PG 基线；隔离原型验证 SQLite + Drizzle + Bun AOT、JSON、短事务、断电恢复模拟和文件重开。若必须换 ORM 或改变旧库模型先停下报告 | 0.5–1 人日 |
| M1 | 先将 PG 调用收口并保持原回归，再建 SQLite 表、迁移与同契约测试；重点审查授权、凭据与并发 | 3–5 人日 |
| M2 | 本机启动、管理员创建、登录、异常恢复。验收新装到登录、重启留存、并发首建及配置缺失保护 | 1.5–2.5 人日 |
| M3 | 空状态、来源预览、设备订阅、成员分享。先验收本机第一条真实订阅，再从第二台设备验收分享隔离 | 2–3 人日 |
| M4 | Mac arm64 AOT、现有 Docker 回归、备份说明、版本和文档。仅本地生成产物，不发布 | 1–2 人日 |

初估 **8–13.5 人日**，主要成本是数据库一致性和使用流程，不是打包。M0 后汇报实测和估算差异。若分批实施，先做到单机可以实际导入订阅，不能以减少授权测试换进度。

### 发布前检查

- 原 37 项测试保留，PG 快照导入与 Schema 隔离仍单独执行。共享业务夹具分别运行 SQLite、PG，对照权限、令牌、五种客户端、JSON、UTC、并发与重启。普通和 AOT 模式都跑，不能只测内存 SQLite。
- 实际浏览器从空目录完成创建管理员、失败重试、保存、复制和扫码。至少一款客户端真实导入；第二台设备验证分享端只允许订阅、禁用成员与关闭分享生效。缺失的设备、OAuth、真实 Passkey 或公网验证逐项标记。
- 干净 Mac 环境验证终端首启、路径含空格与中文、目录只读、重复启动、升级与恢复。用 WSL 的独立测试库验证现有 Docker 模式，PG 缺配置或连接失败不得生成 SQLite。扩展[交付验证](../../scripts/check-delivery.ts)，保留原 HTTPS 场景。
- SQLite 首版提供停服备份说明，不做备份中心：正常退出并确认无写入后备份完整数据目录；不能只复制活跃 WAL 库的主文件。恢复到独立目录验账号、授权与订阅。2.0 不认识 SQLite，不能承诺直接降级。PG 仍由数据库管理员备份，沿用旧配置和兼容镜像回滚。
- 更新 [CI](../../.github/workflows/ci.yml)、[README](../../README.md)、[运行说明](../typescript/README.md)、项目验证规范与 [CHANGELOG](../../CHANGELOG.md)。验收后再统一根版本、API 版本、部署示例到 `2.1.0`。交付实际 Diff、结果、限制和回滚步骤。

### 本地 Web 调试

保留 `bun run dev` 的 PG 沙箱用于兼容回归。新增独立 SQLite 开发数据目录，示例账号仅开发入口可用。Vite 固定回环端口、代理 API 和订阅到开发后端，热更新 Vue 时不重编 AOT、不重启数据库。另用空目录和正式入口复测首次设置，不让示例数据掩盖新装问题。开发目录、正式目录、测试临时目录互不复用。

### 实施记录

M0：隔离 PG 18 基线 37/37、251 断言。Mac arm64 Bun 1.5.0 源码及 AOT 原型均验证 Drizzle + `bun:sqlite`、立即事务回滚、JSON 数字授权、5,000 项字符串数组、中文空格路径、强制终止写进程后 WAL 恢复与完整性检查。这不是完整节点性能测试或物理断电测试。无需更换 ORM 或修改旧 PG 模型。开发不含提交、推送、发布、部署及生产数据变更。

### 2.1.0 本地验收

- [选库与保护](../../apps/api/src/storage.ts)、[SQLite 表和事务](../../packages/database/src/sqlite.ts)、[共享数据操作](../../packages/database/src/index.ts) 已接入。实际保留原 PG 表、初始化和导入路径，SQLite 用 `user_version=1`，没有额外重排 PG 目录。`instance.lock` 是持有独占事务的辅助库，是否占用由系统锁决定，不靠文件是否存在。两种模式使用独立目录；旧 PG 显式配置优先，保留原 Cookie 名。新安装详情见 [README](../../README.md)。
- [首建](../../apps/api/src/auth.ts)复用登录卡片；[订阅分享](../../apps/api/src/sharing.ts)由管理员选择本机回环、私网或虚拟网络 IPv4。Docker 只默认映射管理端口，跨设备须自行映射订阅端口并配置可达 HTTPS 地址。管理页面不承担穿透、域名或证书配置。
- `bun install --frozen-lockfile`、`bun run build:aot`、`bun run check:sqlite`、`git diff --check` 通过。`bun run test` 和 `bun test --aot ./apps ./packages` 各 51/51、345 断言。包含 PG 18 独立 Schema、历史导入、两库业务契约、损坏和未来版本拒绝、缺配置保护、备份恢复、最后登录方式与并发测活。独立程序在临时中文空格路径运行，验证一次性首建、五种订阅、HEAD、分享隔离、禁用恢复及重启。
- WSL 隔离 Compose 实测：无数据库配置、非默认宿主端口、非 root 首建、重启和替换镜像后沿用原 SQLite 卷，`/api/version` 为 `2.1.0`；同一镜像通过原 PG 配置、预置账号、HTTPS Host/Origin、静态资源与历史订阅冒烟检查，未生成 SQLite 主库。测试容器和数据库隧道已停止，保留停止的 Compose 测试容器与卷。没有操作实际部署。
- Chrome 独立上下文从首次设置走到错误重试、保存、复制、二维码；Core Image 解码与剪贴板一致。WSL 经临时 SSH 转发验证分享端 GET/HEAD 与后台隔离；Mihomo 在隔离容器实际加载配置并启动。示例节点不用于真实联网。单次 5,000 节点合成样本：同步写入约 2 ms，读取约 1 ms，Clash 输出约 69 ms，定时器延迟约 72 ms，进程 RSS 约 130 MiB；不是持续负载指标。
- [本地 UI](../../apps/api/src/local.ts)：`bun run dev:ui` → `http://127.0.0.1:5173`，Chrome 验证 Vite 客户端已连接、设备页可用、代理返回 3 个示例源，开发库文件请求被拒绝。修改后端需重启。原 `bun run dev` 继续使用 PG 及构建后的页面。
- 独立包 `dist/sub-egress-darwin-arm64` 约 68.3 MiB，SHA-256 校验和本机 ad-hoc 签名验证通过。未做 Apple 开发者公证、干净系统 Gatekeeper、真实 OAuth/Passkey、公网或长期同步验证。构建保留 Vite 大块与 Bun `reflect-metadata` 警告。未运行远端 CI、发布或部署。PG 回滚使用原配置与 2.0 镜像；SQLite 停服恢复完整目录，不用 2.0 打开 SQLite。
