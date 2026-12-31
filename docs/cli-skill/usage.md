# sub-egress 2.4 CLI 与 Skill 使用指南

## 选择发行包

| 安装场景 | 包名 | 无参数运行 |
|---|---|---|
| 连接已有实例 | sub-egress-cli | 显示命令帮助 |
| 同时运行本地服务 | sub-egress-full | 启动服务，在 Mac 上自动打开工作台 |

两个版本共享同一条命令、登录配置和 Skill。完整版执行管理命令时也通过 API 访问选定的实例。首次启动本机服务用 `sub-egress serve`，后台启动用 `sub-egress serve --no-open`。首次设置流程见 [快速开始](../../README.md)。

### 安装和校验

macOS ARM64、Linux x64 选对应发行包。下载发布页的 install.sh 后执行下列命令。可加 `--dir DIR` 指定安装目录。离线安装加 `--from DIR`，该目录需同时包含二进制和同名 .json 清单。可另用同名 .sha256 文件手工校验。

```sh
bash install.sh --edition cli
~/.local/bin/sub-egress version
~/.local/bin/sub-egress skill status
```

Windows x64 在 PowerShell 中运行下载的安装脚本。离线安装可用 `-From DIR`。安装后可直接使用绝对路径。

```powershell
.\install.ps1
& "$env:LOCALAPPDATA\sub-egress\sub-egress.exe" version
```

在工作台「接口文档」中选择版本，复制指引给 Agent。也可以直接给 Agent 以下任务，按实际情况替换管理源站。

> 请从 sub-egress 官方发布页安装与本机匹配的 cli 版，核对 SHA-256、版本和命令路径，运行 sub-egress skill install 和 skill status。使用 https://example.org 作为管理源站，提示我在本机终端输入个人访问令牌。授权后核对 status 和 capabilities，列出当前账号能看到的台湾节点。

## 绑定管理实例

在工作台「个人账号 → 订阅与访问令牌」创建个人访问令牌。交互式登录隐藏输入。自动化可加 `--token-stdin` 并从受保护的本机文件重定向。登录会验证实例和账号，按 profile 保存于用户目录下的 .config/sub-egress/profiles。默认使用 HTTPS，本机回环地址支持 HTTP。

```sh
sub-egress login --profile work --server https://example.org
sub-egress status --profile work
sub-egress capabilities --profile work
```

只绑定一个实例时可省略 profile。多个实例时每条在线命令都要指定 profile。重新登录同名 profile 会更新绑定。运行 `sub-egress logout --profile work` 解除本机绑定，远端撤销在安全页进行。旧服务仅开放兼容的基础读取命令。

## 日常操作

| 任务 | 命令 | 如何核对 |
|---|---|---|
| 查询来源 | `sources list`、`sources show 3` | 查看 subscribed、enabled、checked、revision、count |
| 刷新指定来源 | `sources refresh 3` | 仅远程来源可刷新，按账号归属和角色授权 |
| 查询台区节点 | `nodes list --region TW --limit 50 --offset 0` | 结合 total 翻页，记录 feed、index 和 revision。`hop=relay` 的显示名带 `↪ `，地区仍按名称 |
| 指定测活 | `nodes ping --feed 3 --index 0 --revision 2` | 版本来自上次列表，变化时重新选择。延迟为服务端探测结果 |
| 查看分流 | `groups list`、`rules list`、`rules check example.org` | 核对规则来源、目标及回退提示。实际设备出口还受客户端选择影响 |
| 检查地区 | `regions list` | enabled 属于平台，count 属于当前账号 |
| 修改地区 | `regions enable TW`、`regions disable TW` | 管理员先预览，再执行 nextCommand |
| 查看生成结果 | `subscription inspect --target flclash` | 支持 clash、flclash、stash、sing-box，base64 返回 supportsGroups=false |
| 查看生成设置 | `settings list` | 返回平台默认值、当前账号覆盖和实际生效值 |
| 平台默认输出 | `settings target clash`、`settings interval 24` | 格式为 clash、stash、sing-box 或 base64。间隔 1 至 168 小时 |
| 注册与后台任务 | `settings registration disable`、`settings sync 120` | 测活用 `settings ping 5`，填 0 暂停。仅管理员可改 |
| 供应商分组 | `providers list`、`providers account disable` | 平台开关用 `providers enable/disable`。账号 `inherit` 跟随平台 |
| 跳板与动态全局 | `relay list`、`relay hops HK,TW,SG,KR` | 目标大区用 `relay targets JP`。两组必须互斥。动态全局用 `relay global enable/disable`，默认关闭。精选高级跳板组用 `relay premium enable/disable`，默认开启。`[中转·CODE]` 默认手工选择，平台用 `relay manual enable/disable`，账号用 `relay account manual/auto/inherit`。中间跳板池保持自动测速 |
| 来源编码 | `sources list`、`sources set-code 3 SD` | 节点显示名使用该编码；创建时可留空自动推断 |
| 名称国旗 | `flags list`、`flags groups disable` | 节点国旗用 `flags nodes enable/disable`。默认都关闭 |

表中命令均以 `sub-egress` 开头。列表默认每页 50 条，最大 500 条。离线帮助用 `sub-egress help` 或 `sub-egress help regions enable`。

地区计划有效期 10 分钟，绑定账号、实例、地区、动作与平台配置版本。启用 TW 会追加地区选择器。当前账号缺少普通台湾节点时会返回 generated=false。关闭通配中的某一地区会改成显式列表，未来新增地区需手动开启。平台页并发保存冲突时保留表单草稿，复制本次改动，刷新后核对并合并。旧版客户端仍支持无条件全量保存。

### 机器输出

业务操作在 stdout 返回一份 JSON，`--human` 开启缩进。可读取 schemaVersion、ok、code、data、warnings、nextCommand。帮助与 skill dump 为纯文本。

| 退出码 | 处理 |
|---|---|
| 0 | 请求成功。地区操作查看 changed 和 generated |
| 2 | 查看对应 help 和参数 |
| 3 / 4 | 重新授权 / 核对账号权限 |
| 5 / 6 | 检查网络、服务或文件 / 实例或发行包缺少能力 |
| 7 | 重新读取当前状态，处理冲突后再操作 |
| 8 | 先回读核对写入结果 |
| 10 | 预览完成。核对 scope、before、after 和 warnings，再使用 nextCommand |

## 更新、切换和回退

```sh
sub-egress update check
sub-egress update
sub-egress update --edition full
sub-egress update --edition cli --from dist/release
sub-egress skill status
```

普通更新保留发行类型。互换前核对命令实际路径。切换到 cli 后，本路径提供管理客户端，本机服务再次启动需要 full。运行中的服务先安排停服。Windows 通过独立 PowerShell 安装进程替换文件，CLI 核对版本后返回。Windows 2.4.1 首次升级请使用新版 install.ps1，之后可以使用 update。更新已受管的 Skill 后重载 Agent。

程序备份在同目录的 sub-egress.previous 或 sub-egress.exe.previous。用 `bash install.sh --rollback` 或 `.\install.ps1 -Rollback` 恢复，指定过安装目录时使用相同目录。回退后运行 version 和 skill status，按需运行 skill install。数据库版本兼容性按对应版本发行说明核对。

Skill 默认安装到 `~/.agents/skills/sub-egress`。`skill status` 默认检查全部 4 个内置目标（`agents`、`claude`、`codex`、`agy`），不支持 `--all`。`skill install` 支持 `--target NAME`（可重复或逗号分隔）和 `--all --force`（`--all` 必须配合 `--force`）；`skill uninstall` 支持 `--target NAME` 或 `--dir PATH`，不支持 `--all` 与 `--force`。已有本地修改时，使用 `sub-egress skill install --dir ./sub-egress-review` 导出新版比较。主文件和 references 均随可执行文件分发。

本地配置与备份目录沿用既有布局（`~/.config/sub-egress` 与 `~/.local/share/sub-egress/backups`），不会迁移或覆盖已有用户备份。可运行 `sub-egress doctor` 只读检查唯一入口、目录权限与默认 Skill 状态。

## 构建分工

GitHub Actions 使用 Ubuntu。先执行 `bun run build`，再执行 `bun scripts/build-cli.ts --cross=linux-x64`、`--cross=darwin-arm64` 或 `--cross=windows-x64`，交叉编译文件写入 dist/cross/release。自有机器从相同版本标签执行 `bun run build:packages` 生成原生包，检查通过后同步替换对应附件与校验清单。

## 开发验证

开发机可在仓库根目录执行 `bun run link`，在 `~/.local/bin/sub-egress` 创建指向 `apps/cli/src/main.ts` 的唯一开发态符号链接，自动清理遗留的 `~/.bun/bin/sub-egress` 并安装默认 `agents` Skill（不修改 shell rc 文件）。用 `which -a sub-egress` 和 `sub-egress doctor` 核对入口唯一性。

在独立的 PostgreSQL 18 开发库上运行仓库测试。执行 `bun run build:packages` 构建本机发行包，`bun scripts/check-cli.ts` 验证安装、切换、校验失败和回退，`bun run check:sqlite --with-cli` 验证无源码启动与跨发行包授权。发布清单和校验文件位于 dist/release。

## 订阅源诊断

- `sub-egress sources show 3 --human` 显示格式、链接数、用量、到期时间、缓存标记、上次成功时间和最新记录。JSON 配额使用字节及 Unix 秒。checked 代表最后检查，lastSuccess 仅反映启用诊断后的成功刷新，缺失为 null。
- `sub-egress sources probe 3` 下载并解析已存链接。它会消耗上游请求额度，不更新节点、状态、版本或历史。结果包含协议、数量、流量及耗时。
- `sub-egress sources history 3 --limit 10 --offset 0` 返回最近记录，每页最多 30 条。加 `--request-id UUID` 查询本人发起的刷新。记录按来源保留最近 30 条已结束任务，最长 30 天。后台清理将超过 20 分钟未完成的任务标为 unknown。预检和历史共用每账号每分钟 60 次的实例内限制。
- `sub-egress sources refresh 3` 仅提交一次。断连或网关错误后按请求 ID 回读，退出码 8 表示结果待确认，按 nextCommand 查询。旧版只能核对版本变化，无法确认归属。去重只在记录保留期间有效。

只有个人源所有者和共享源管理员可以预检或查询记录。共享订阅者仍可查看基础详情。诊断中的 linkIndex 和 redirectIndex 从 0 开始，durationMs 为毫秒。先看直连，再看代理。INVALID_PROXY 时检查 SUBSCRIPTION_SYNC_PROXY 的变量展开、协议、主机和端口。HTTP_STATUS 时检查状态码，PARSE_FAILED 时检查格式。使用已有 HTTPS 下载限制，不能通过诊断请求指定代理。

API 通过 capabilities 的 sources history 和 sources probe 协商。GET /api/sources/:id/diagnostics 接受 requestId、limit、offset。POST /api/sources/:id?requestId=UUID 返回 record，按账号、来源和请求 ID 去重。POST /api/sources/probe?diagnostics=1 返回 attempts。未传新参数的旧调用继续使用原响应。

## 来源下载策略

执行 `sub-egress sources set-mode 3 proxy-first` 修改一个远程来源。使用 `sub-egress sources show 3` 查看 downloadMode，使用 `sub-egress sources probe 3 --human` 验证尝试顺序。修改策略不下载订阅，不改变设备分流。个人源由所有者管理，共享源由管理员管理。API 使用 PUT /api/sources/:id，并同时提交 downloadMode 和当前 revision。

| 值 | 下载行为 |
|---|---|
| direct-first | 默认直连，连接故障时尝试已配置的代理 |
| proxy-first | 优先走服务器代理，代理缺失、无效或连接故障时尝试直连 |
| proxy-only | 只走代理，代理不可用时失败并保留已有节点 |
| direct-only | 只允许直连 |

代理使用服务器的 SUBSCRIPTION_SYNC_PROXY。四种模式都保留服务器 DNS 和地址安全检查，证书错误、上游 HTTP 拒绝和解析错误不会切换线路。SOCKS5 静态条目无需下载。
