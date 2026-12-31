# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.12.0] - 2026-12-31

- 工作台补齐生成设置：概览显示当前生效值，全局设置按跳板与名称分组，账号级供应商分组和目标跳板组改到分流策略页。
- CLI 新增 `settings list`，以及管理员可用的 `settings target`、`settings interval`、`settings registration`、`settings sync`、`settings ping`。`flags list` 只返回国旗开关。同步更新随包 Skill。

## [2.11.0] - 2026-12-31

- `[中转·CODE]` 目标跳板组默认改为手工选择落地出口，平台和账号都可改回自动测速。中间 `[中转]` 跳板池保持自动测速。公司内网策略组改用独立图标。

## [2.10.0] - 2026-12-31

- 为主出站、精选高级、副出站、GLOBAL 和跳板组补上图标。策略组名称和节点名称中的国旗改为平台开关，默认关闭，地区组仍保留国旗图标。已保存的带国旗默认出口仍会匹配到新的组名。

## [2.9.1] - 2026-12-31

- 账号没有精选高级节点时，`精选高级` 默认仍是主出站。目标跳板组只作为候选，不作为默认出口。

## [2.9.0] - 2026-12-31

- 每个目标大区生成 `[中转·CODE]` 跳板测速组，具体 `⚡→` 副本只进入该组。对应手工大区可选测速组、跳板组和直连节点。`relayPremium` 默认开启，把目标跳板组挂进精选高级。跳板大区和目标大区继续互斥。
- 订阅源增加编码。节点显示名会清洗上游 `[CODE]` 前缀，再补上本源编码。CLI 新增 `sources set-code` 和 `relay premium enable|disable`。
- 地区目录扩展到常用国家，地区组挂国旗图标。台湾地区使用中国大陆国旗。

## [2.8.0] - 2026-12-31

- 平台可配置跳板大区和目标大区，默认仍为 `HK,TW,SG,KR` 跳到 `JP`。两组大区不能重叠。CLI 新增 `relay list`、`relay hops`、`relay targets`。
- 主出站和副出站只保留手工大区，以及尚未被手工大区覆盖的测速大区。具体节点和 `⚡→` 副本不再进入端口组；`⚡→` 只出现在对应目标大区的手工组中。
- `[动态·全局]` 改为平台开关，默认关闭。CLI 新增 `relay global enable|disable`。同步更新随包 Skill。

## [2.7.1] - 2026-12-30

- 允许 API 密钥调用供应商分组查询与开关，CLI 的 `providers` 命令可以实际生效。
- 入口探测超时后不再把失败结果永久缓存；入口仍未知的节点会继续重试。

## [2.7.0] - 2026-12-30

- 探测节点入口归属地，名称地区与入口地区不一致时记为机场自带中转，显示名加 `↪ ` 前缀。地区分组仍按名称。CLI 节点列表返回 `hop` 与 `entryRegion`。
- Clash、FlClash 和 Stash 为每个供应商生成自动测速组 `[源·CODE]` 和手工选择组 `[供应商·CODE]`。平台与账号可分别开关；关闭后不再生成这些组。业务策略组仍只引用策略组，不直接放入节点。
- CLI 新增 `providers list`、`providers enable`、`providers disable` 和 `providers account enable|disable|inherit`。同步更新随包 Skill。

## [2.6.0] - 2026-12-30

- 每个远程订阅源可选择直连优先、代理优先、仅代理或仅直连。预检、手动、批量与定时刷新统一使用该策略，重定向保留策略。
- 工作台新增下载策略选择器，CLI 新增 `sources set-mode ID proxy-first`，列表和详情均显示下载策略。同步更新随包 Skill。
- PostgreSQL 和 SQLite 增量添加下载策略字段，旧来源保持直连优先。升级前请备份数据。

## [2.5.0] - 2026-12-30

- CLI 来源详情展示订阅格式、流量、到期时间与缓存状态。新增 `sources probe` 无写入预检、`sources history` 历史查询，更新随包 Skill。
- 记录直连、代理、解析和保存阶段的脱敏诊断信息，启动时检查同步代理配置。刷新请求支持按请求 ID 去重，网关错误后只回读确认结果。
- PostgreSQL 和 SQLite 启动时增量创建刷新记录与最近成功时间表。每源保留最近 30 条已结束记录，最长 30 天。升级前请备份数据。

## [2.4.1] - 2026-12-29

- GitHub 统一在 Ubuntu 上交叉编译发行包，原生 AOT 由自有机器构建。修复交叉编译完整版的内嵌工作台资源路径。
- 修复 Windows 纯 CLI 自更新的独立程序识别与安装进程生命周期问题。更新后核对实际版本、保留上一版备份并清理本次暂存文件。Windows 2.4.0 用户首次升级请使用新版 install.ps1。

## [2.4.0] - 2026-12-29

- 新增同名纯 CLI 和完整发行包，内嵌 Agent Skill、离线帮助、安装校验、更新与回退。工作台接口文档提供安装提示词和可用下载。
- 新增按实例授权、来源与节点查询、单源刷新、指定节点测活、规则命中预测、订阅组摘要及地区选择器预览与条件更新。
- 平台表单检测并发保存冲突。修复批量节点列表可能被解析为空筛选条件的问题。

## [2.3.2] - 2026-12-28

- 工作台视觉改版为「精密控制台（石墨纸面 + 信号橙）」风格（同步适配深色模式）：
  - 更新 `style.css` / `manage.css` 全站设计令牌、暖石墨浅/深色盘、`--font-mono` 等宽数字与 28px 图纸细网格背景；侧栏改为实色配左侧 3px 橙色选中条、墨黑底橙色 Logo 与键帽 `⌘K`；页头新增铭牌眉标与分割线，面板头统一底部发丝分割线。
  - 统一按钮、表单、方角开关、等宽表头与左对齐紧凑表格；统计卡合并为横向读数带（`.summaryGrid`）；新增全局 `.status` 圆点状态语言并在用户管理、概览、节点延迟、订阅源等处落地。
  - `Sources.vue` 改为对齐的四列列表视图（窄屏回落堆叠）；`Diagnosis.vue`、`PlatformSettings.vue`、`Security.vue` 去除嵌套灰底子卡片；`Docs.vue`、`Modal.vue`、`FieldSelect.vue`、`OverviewPage.vue`、`Login.vue` 与各子页清理硬编码蓝/紫/旧胶囊圆角（`99px`/`999px` 清零）。
  - 修复移动端（`<= 820px`）全局 `footer` 绝对定位规则误伤页面内部 `<footer>` 的问题（收窄为 `aside > footer`），并补齐移动端主区防溢出约束。
- 新增 `docs/design/visual-redesign-handoff.md` 记录本次视觉改版规范与过程。

## [2.3.1] - 2026-12-27

- 将 `[中转] 🚀 亚洲近邻TCP跳板` 的 `url-test` 探测周期从 `interval: 600, tolerance: 150` 收紧为 `interval: 180, tolerance: 100`，加快踢出晚间抖动/超时跳板并保留 100ms 内的 HTTP/2 长连接复用稳定性。

## [2.3.0] - 2026-12-26

- Clash、FlClash 和 Stash 订阅新增 `[中转] 🚀 亚洲近邻TCP跳板`（`url-test`，`interval: 600`、`tolerance: 150`），自动聚合港/台/新/韩纯净直连 TCP 节点（剔除 `CDN`、`xhttp`、`hysteria2`/`tuic` 等 UDP 及已有 `dialer-proxy` 节点）。
- 当同时存在可用亚洲近邻 TCP 跳板和日本纯净 TCP 节点时，保留原节点不动，自动生成 `⚡→ <原节点名>` 链式代理副本（`dialer-proxy` 指向该跳板组，家宽/原生节点优先排序），置顶加入 `[地区·日区] 🇯🇵 日本节点`、主出站与副出站（Stash 不含副出站），且绝不塞回跳板组或动态测速组以防环路。无可用跳板或落地节点时跳过，不影响 Sing-box 与 Base64 输出。
- 新增 `docs/design-system.md` 并全面采用 Apple HIG 浅色极简去框化设计系统（同步适配深色模式）：升级 `style.css` / `manage.css` 全站 Token、毛玻璃侧栏、实时数量角标/健康圆点与 `v2.3.0` 版本标签；重做概览页为 Hero SVG 贝塞尔连线拓扑画布 + 无卡片指标带 + 极简双栏布局，统一全站子页面按钮、表单、搜索框、分段 Tab、徽章与表格视觉。

## [2.2.3] - 2026-12-22

- 业务策略组新增可选 `icon` 字段（仅允许无凭据 `https://` 链接，推荐透明背景 PNG），在 Clash、FlClash 与 Stash 订阅配置中输出对应策略组 `icon`，并在工作台策略组卡片中支持图标预览与编辑。

## [2.2.2] - 2026-12-22

- 放开 API 密钥对工作台常规接口的读写权限（`/api/routing`、`/api/routing/check`、`/api/settings`、`/api/sources*`、`/api/shared/:id`、`/api/ping`，管理员密钥可修改 `/api/admin/platform`），同时继续禁止密码、通行密钥、密钥管理、用户管理和订阅令牌轮换等高危操作。
- 设备页在 macOS 选择 FlClash 时预填 `utun0`，保留手动修改与清空能力。

## [2.2.1] - 2026-12-22

- Clash、FlClash 和 Stash 支持 `ts_interface`，仅为 `100.64.0.0/10` 内的代理节点指定出站网卡。留空保持原配置，无需开启内嵌 Tailscale。
- 设备页新增可选网卡名，订阅链接和二维码同步更新。修复场景见 [#16](https://github.com/yingqing-dev/sub-egress/issues/16)。

## [2.2.0] - 2026-12-21

- 订阅源支持按地址选择 Clash、Sing-box、Base64、SOCKS5 或自动识别。高级节点标签增加选中反馈，保留分组和优选规则。
- 设备页按系统推荐客户端，提供官方下载入口和内嵌扫码预览。FlClash 支持 `target=flclash`，旧设备链接仍可使用。
- 新增一次性登录链接、通行密钥验证改密与移除密码、个人资料和关联身份管理，优化移动端登录与主题选择。
- **升级注意**：管理 API 改用 `links`，不再接受 `content` 或原始配置文本。升级前备份数据库、停止旧实例；新版自动迁移地址结构和 SQLite 版本，前后端需同步更新。回退时一并恢复升级前的数据库。

## [2.1.0] - 2026-12-20

- Mac arm64 单文件和 Docker 新装默认使用 Bun SQLite，首次通过一次性配对创建管理员；原 PostgreSQL 账号、令牌和 HTTPS 反代配置继续使用，不自动搬库。
- 新增首个来源引导、设备链接手动复制、成员订阅链接与独立分享端口。默认只在本机管理。
- `bun run dev:ui` 使用隔离的 SQLite 示例库和 Vue 热更新；保留 PostgreSQL 沙箱。独立程序只交付 Mac arm64，Docker 仍运行源码。

## [2.0.0] - 2026-12-20
### Changed
- 改为 TypeScript 工作区，采用 Hono、Vue 和 PostgreSQL，统一构建、测试和部署入口。
- 通过一致性快照迁移账号、凭据、订阅令牌、来源及规则，保留历史设备订阅地址。
- 主分支移除旧版实现和配套工具，旧版本仍可从 Git 历史查阅。

## [0.13.7] - 2026-12-19
### Added
- Support `__TAILSCALE_PROXY__` as a `default_target` for visible route group cards (e.g. `0️⃣ 私人内网`): offers `[<ts_node>, DIRECT]` when `include_tailscale=true` and `[DIRECT]` when `false`, and hoists its rules above `fake_ip_bypass_domains`.
- Align `evaluate_domain_route` precedence and source labels with the generated Clash rules.
### Changed
- Relabel `fake_ip_bypass_domains` in `SettingsModal` to **默认直连域名（绕开 Fake-IP）** with an explicit note that it emits top-level `DOMAIN-SUFFIX,<domain>,DIRECT` rules, and add the Tailnet option to route group cards and the `__TAILSCALE_PROXY__` hint to `custom_rules`.

## [0.13.6] - 2026-12-19
### Added
- Support `__TAILSCALE_PROXY__` placeholder in `custom_rules`: rules containing it are hoisted before `fake_ip_bypass_domains` (`DOMAIN-SUFFIX,<root>,DIRECT`), expanding to the emitted `type: tailscale` proxy node when `include_tailscale=true` and `DIRECT` when `include_tailscale=false`.
### Changed
- Pass official Docker Hub base images (`python:3.14-slim` / `node:24-alpine`) via `build-args` in `.github/workflows/docker.yml` while keeping `Dockerfile` defaults unchanged for mainland/Gitea builds.

## [0.13.5] - 2026-12-19
### Fixed
- Hide the embedded Tailscale opt-in toggle on the `FlClash` tab, always emit `include_tailscale=false`, and update the client hint to remind users to enable FlClash's built-in Tailscale in app settings (new Concord-based FlClash no longer supports legacy `proxies[].type: tailscale`).
- Only enforce `ts_hostname` validation on `clash` and `stash` tabs so switching to `FlClash` never leaves copy/QR actions disabled.
- Rewrite `IP-CIDR,100.64.0.0/10,DIRECT,no-resolve` to route through the emitted `type: tailscale` proxy node when `include_tailscale=true`, fixing Tailnet-only internal domain access on clients without a system `utun0` (e.g. HarmonyOS ClashBox / iOS Stash).

## [0.13.4] - 2026-12-19
### Fixed
- Allow admins to edit their own private sources in `AdminSources` (returning `can_edit: true`, full `url`, and `raw_content` for `local_yaml` only when `owner_user_id == admin.id`, while keeping other tenants' private sources masked and read-only).
- Route saves of an admin's own private source to `PUT /api/sources/{id}` and hide share-scope/whitelist controls so private ownership and `is_shared: false` are strictly preserved.

## [0.13.3] - 2026-12-19
### Changed
- Replace the static client hint line in `OutboundFeed` with a dynamic single-sentence description matching the active tab.
- Remove the `Base64 / URI` UI entry from `OutboundFeed` while keeping backend `?target=base64` compatible.

## [0.13.2] - 2026-12-19
### Changed
- Simplify the `OutboundFeed` target selector from kernel names to 4 uniform client app tabs (`通用 Clash` | `FlClash` | `Stash` | `Sing-box`), moving `Base64 / URI` to a subtle secondary toggle link while keeping `?target=base64` fully compatible.
- Emit explicit `?target=clash&include_tailscale=false` for `FlClash` when the Tailscale opt-in toggle is off, and show the Tailscale toggle consistently across `通用 Clash`, `FlClash`, and `Stash`.

## [0.13.1] - 2026-12-19
### Changed
- Make `include_tailscale` strictly opt-in (`false` by default) across **all** clients (`clash`, `flclash`, `stash`, OpenClash, WSL Mihomo) so no device or low-memory router accidentally spins up an embedded Tailscale node. Only explicit `?include_tailscale=true` emits `proxies[].type: tailscale` and preserves dependent `dialer-proxy` hops.

### Added
- Add a minimal "包含内嵌 Tailscale 节点" toggle (default off) and optional `ts_hostname` input with real-time DNS label validation in `OutboundFeed`, synchronized across preview URL, clipboard copy, deep-link scheme, and QR code (disabling copy/QR when invalid).

## [0.13.0] - 2026-12-19
### Added
- Support `?client=stash|flclash|clash`, `?include_tailscale=true|false`, and `?ts_hostname=<label>` on `/c/{token}` so FlClash/desktop clients omit embedded `proxies[].type: tailscale` nodes (stripping dependent `dialer-proxy` hops) while iOS Stash and generic Mihomo clients (such as HarmonyOS ClashBox) keep them with per-device hostnames (Stash defaults empty or legacy `flclash-client` hostnames to `stash-ios`).
- Add repository guardrails (`tests/lint/` length ratchets, layering checks, repo hygiene checks), `comment_density.py` hook, `.pre-commit-config.yaml`, and frontend unit tests in CI.

### Changed
- Decompose `backend/app/api.py` into `api_deps.py` and `backend/app/routers/`, split `backend/app/builder.py` into `backend/app/builders/`, extract `backend/app/ping_worker.py` from `syncer.py`, and extract `*.logic.js` modules from large Vue components so every source file under `backend/app/` and `frontend/src/` is ≤ 500 lines.

## [0.12.3] - 2026-12-17
### Removed
- Retire the legacy forward-auth login, callback and header-based binding endpoints. Use explicit OIDC or GitHub linking instead.

## [0.12.2] - 2026-12-17
### Added
- Support `?target=stash` export and automatic Stash compatibility mode when `User-Agent` identifies Stash on `?target=clash` requests, stripping Mihomo-only top-level keys (`listeners`, `tun`, `sniffer`, `find-process-mode`, `unified-delay`, `tcp-concurrent`), reserved `GLOBAL` / terminal outbound groups, and incompatible proxy fields (`state-dir`, `alterId`, `cipher`).

### Fixed
- Sanitize upstream Clash proxy fields across both Clash and Stash exports: drop `null` fields (such as `flow: null`), remove outbound AnyTLS `padding-scheme`, strip zero `up`/`down` on Hysteria2, ensure default `xhttp-opts` on VLESS `xhttp` nodes, and omit `tolerance` on `fallback` groups.
- Omit the standalone `[手动] 专用节点` proxy group when an enabled route group card already covers all manual nodes and no rules reference `[手动] 专用节点` directly.

## [0.12.1] - 2026-12-16
### Added
- Optional, explicit profile sync for bound OIDC and GitHub identities, including account cards, display mappings and a private filtered JSON view.

## [0.12.0] - 2026-12-16
### Added
- Optional OIDC authorization code login with PKCE and explicit account linking. Existing Authentik, GitHub, local and passkey sign-in remain available.

## [0.11.11] - 2026-12-15
### Added
- Support multiple newline-separated subscription URLs in a single `Source` (merging and deduplicating nodes across protocols under one supplier, disambiguating identical display names, preserving healthy nodes on partial failures, and counting `subscription-userinfo` traffic quota only once).
- Verify standard TLS handshakes and certificates (using `certifi` CA bundle) during node latency checks for TLS-mandatory (`anytls`, `trojan`) and TLS-enabled TCP nodes (excluding Reality and `skip-cert-verify: true`), surfacing expired/invalid certificates as `tls_error` ("证书异常") in the node pool.

## [0.11.9] - 2026-12-15
### Changed
- Scoped route group cards whose `default_target` is `[手动] 专用节点` strictly to manual-only nodes plus `DIRECT`, eliminating unrelated public/regional proxy clutter and intermediate selector nesting.
- Deduplicated `[动态·XX]` dynamic groups from route group card candidates whenever the same region is already exposed via a `[地区·XX]` regional selector wrapper.

## [0.11.8] - 2026-12-15
### Added
- Support native Mihomo `type: tailscale` proxy entries without requiring `server`/`port` in Clash YAML parsing and skip TCP ping checks for `tailscale` / hostless nodes.
- Support `dialer_only: true` nodes (emitted in Clash `proxies` solely as underlying dialer hops without cluttering selector groups) and automatic `dialer-proxy` rewriting from raw node names to formatted `display_name`.

## [0.11.7] - 2026-12-15
### Changed
- Renamed `custom_direct_domains` to self-explanatory `fake_ip_bypass_domains` across ORM models, API payloads, Clash/Sing-box builders, and frontend settings UI, clarifying that this list is specifically for domains requiring both `DIRECT` routing and DNS `fake-ip-filter` bypass (while regular direct domains belong in route group cards).
- Added automatic in-place startup migration in `init_db()` (PostgreSQL & SQLite) to rename `users.custom_direct_domains` and `settings.custom_direct_domains` directly to `fake_ip_bypass_domains` without carrying dual-field compatibility.

## [0.11.6] - 2026-12-11
### Changed
- Removed hardcoded personal domains/IPs from defaults so a fresh install is fully generic: `custom_direct_domains` now defaults to empty, `custom_nameserver_policy` no longer injects private domains, and GitHub OAuth no longer auto-falls back to a private proxy (only `GITHUB_PROXY` / `OUTBOUND_PROXY` environment variables are honored). Updated the k8s example and frontend placeholders accordingly.
- Masked subscription source URLs returned by the API: regular users only receive `scheme://host/***` for shared sources, and admins only receive raw URLs for shared sources, never tenant private-source URLs, preventing embedded airport tokens from leaking.

### Removed
- Removed the legacy global `write_api_token` setting (default value, admin settings payload/response, and the admin UI field). It was never validated by any endpoint and defaulted to a hardcoded string; use per-user Personal API Tokens instead.

## [0.11.5] - 2026-12-11
### Changed
- Made `[地区·XX]` dual-layer region selectors configurable at runtime via global setting `region_selector_countries` (default: `JP`, supporting comma-separated country codes like `JP,US`, `ALL`, or empty to disable) without requiring redeployment; exposed in `GET/PUT /api/admin/settings` and `AdminRules.vue`.

## [0.11.4] - 2026-12-11
### Added
- Added regional `select` wrapper groups (`[地区·日区] 🇯🇵 日本节点`, `[地区·美区] 🇺🇸 美国节点`, etc.) via `extract_region_selectors` in both Clash and Sing-box exports. Each group defaults to the corresponding `[动态·XX]` `url-test` auto-selector and lists that region's physical nodes for manual pinning without affecting existing top-level selectors.
- Updated `SettingsModal.vue` preset options with `[地区·XX]` regional selector groups.

## [0.11.3] - 2026-12-11
### Added
- Route group cards (`default_target`) now accept any valid existing outbound group name (such as regional `url-test` groups like `[动态·日区] 🇯🇵 日本最佳低延迟`, source groups, or manual group) in addition to `premium`, `main`, and `direct`, with safe fallback when a target group is unavailable in a filtered node pool.
- Updated `SettingsModal.vue` route group selector with regional dynamic group presets and fallback display for custom API-configured targets.

## [0.11.2] - 2026-12-10
### Fixed
- Sync `uv.lock` package version with `pyproject.toml` so locked Docker builds succeed cleanly.

## [0.11.1] - 2026-12-10
### Added
- Clash/Mihomo exports now include a default `tun` block (`enable: false`) with `route-exclude-address` covering standard private/multicast ranges and Tailscale CGNAT (`100.64.0.0/10`), preventing TUN mode from hijacking Tailscale traffic when enabled on clients.

## [0.11.0] - 2026-12-05
### Changed
- Main outbound (`[7897] 主出站` in Clash, `PROXY` in Sing-box) now appends premium groups and nodes as manual candidates after all standard candidates. The default first member remains the standard dynamic global group; the premium selector (`精选高级` / `PREMIUM`) is never added to main, preserving the one-way `精选高级 → 主出站` edge and avoiding a cycle. Terminal outbound (`[7898] 副出站`) remains standard-only.

## [0.10.0] - 2026-12-03
### Added
- Manual-only nodes: a local YAML proxy marked `manual_only: true` stays out of dynamic, regional, source, main, terminal, and GLOBAL pools, and is exposed only through a `[手动] 专用节点` selector. Sing-box and Base64 exports skip manual-only nodes.

## [0.9.1] - 2026-12-02
### Fixed
- Subscription sync and link probing can retry HTTPS subscriptions through an optional `SUBSCRIPTION_SYNC_PROXY` after a connection failure.

## [0.9.0] - 2026-11-30
### Added
- Per-user self-maintained Routing Rule Group Cards (`Gemini`, `Claude`, `OpenAI`, `AI 编程`, plus custom cards) so each AI service becomes an independent top-level `select` / `selector` group in Clash / Sing-box clients.
- `GET /api/user/route-groups`, `PUT /api/user/route-groups`, and `POST /api/user/route-groups/reset` endpoints for per-user card management.
- `策略组卡片` tab in Settings modal for managing per-user routing rule group cards.

## [0.8.1] - 2026-11-29

### Added
- **Sync Retry & Configurable Interval**: Added automatic retry with backoff (`2s`, `5s`) for transient upstream subscription errors (`429`, `5xx`, timeouts) and configurable `SYNC_INTERVAL_MINUTES` defaulting to `120` minutes (2 hours) instead of 30 minutes.
- **Detailed Source Status & Error Banner**: Source cards now distinguish `正常`, `同步中`, `待同步`, and `异常`, showing the exact `error_message` while reassuring users that previously synced nodes remain active.
- **Default-Masked Subscription URL**: Masked `/c/<token>` in the homepage subscription box by default with an eye toggle (`显示` / `隐藏`) to prevent accidental token exposure in screenshots while keeping copy and QR actions working normally.

### Changed
- **Metadata-Only Source Edits**: Updating source `name`, `tier`, `enabled`, `share_scope`, or `granted_user_ids` no longer triggers unnecessary remote subscription fetches when `url` and `raw_content` are unchanged.

## [0.8.0] - 2026-11-29

### Added
- **Personal API Tokens (PAT)**: Added revocable long-lived `se_pat_...` API tokens backed by the new `api_tokens` table (storing only SHA-256 hashes, optional expiration, `last_used_at` tracking, and a 10-token cap per user) for headless Agent and script calls via `Authorization: Bearer`.
- **Security Center UI Tab**: Added an `API 密钥` tab in `UserSecurityModal.vue` with token creation, one-time plaintext reveal + `curl` snippet, and inline-confirmed revocation.

### Security
- **Interactive-Session Guard for High-Risk Actions**: Restricted password changes, passkey registration/removal, OAuth identity unlinking, PAT management, and admin user credential resets to interactive browser sessions (`sub_egress_session` / non-PAT), rejecting `se_pat_...` bearer tokens with `403`.

## [0.7.1] - 2026-11-29

### Added
- **Per-User `custom_premium_domains`**: Every user can now configure their own `精选高级` domains in personal subscription settings (`/api/settings`, `/api/user/settings`), isolated per account in Clash and Sing-box exports.
- **Routing Overview & Domain Route Tester**: Added `/api/routing/overview` and `/api/routing/check`, along with an inline domain route tester on the homepage and a full routing lookup tab in the settings modal.
- **Tailscale `fake-ip-filter` Bypass**: Included `+.tailscale.com`, `+.tailscale.io`, and `+.ts.net` in default Clash DNS `fake-ip-filter` so clients no longer require local override scripts.

### Fixed
- **Gemini Web Subdomains**: Added `geminiweb-pa.clients6.google.com`, `gemini.gstatic.com`, `bard.google.com`, `aisandbox-pa.googleapis.com`, `proactivebackend-pa.googleapis.com`, and `geller-pa.googleapis.com` to built-in `精选高级` AI domains so Gemini traffic does not split across normal `google.com` / `gstatic.com` rules.

## [0.7.0] - 2026-11-28

### Added
- **Explicit Source Tiering (`standard` / `premium`)**: Added a persistent `tier` field on `Source` so administrators and users can explicitly mark high-cost/clean-IP sources (`精选高级`) instead of relying on keyword heuristics.
- **Dedicated `精选高级` & `GLOBAL` Routing**: Added a top-level `精选高级` Clash selector (`PREMIUM` in Sing-box) backed by `[动态·精选高级] ⭐ 精选高级主备`, plus an explicit `GLOBAL` selector defaulting to `[7897] 主出站` to prevent accidental premium traffic burn in global mode.
- **Shared-Source User Whitelist ACL**: Added `share_scope` (`all` / `selected`) and `source_user_grants` across source listing, node pool, latency ping, user toggles, and all subscription export targets (`/c/{token}`).
- **Configurable Premium Domains & Admin UI**: Added `admin_premium_domains` in global rules (with collapsible built-in AI domains), whitelist user selection and `local_yaml` content input in `AdminSources`, and homepage private-source tier switching.

### Changed
- **Eliminated Keyword-Based Residential Guessing**: `sync_single_source` now derives node premium status solely from `Source.tier` rather than node-name or hostname heuristics.
- **Isolated Standard Outbounds**: `[7897] 主出站`, `[7898] 副出站`, regional `url-test` groups, and `[动态·全局] 🌐 日常全网优选` exclude `premium` nodes (falling back only when an account has zero standard nodes); AI and high-risk domains route to `精选高级` while general Google services and `MATCH` stay on `[7897] 主出站`.

### Fixed
- **Admin Rule Settings Loading**: Fixed `get_system_settings()` to retain `admin_direct_domains`, `admin_proxy_domains`, `admin_premium_domains`, and `admin_rules` persisted in `settings`.
- **Custom Rules Hint**: Updated custom rule placeholders to reference `__MAIN_PROXY__` and `__PREMIUM_PROXY__`.

### Upgrade
- Back up the database before upgrading; startup idempotently adds `tier` and `share_scope` columns on `sources`, creates `source_user_grants`, and initializes existing sources containing residential nodes to `tier='premium'` once.

## [0.6.4] - 2026-11-26

### Security
- **Enforce Token-Only Subscriptions**: Remove the unauthenticated `/feed` endpoint and the `require_token=false` loose mode; all subscription exports now require a valid, active user token via `/c/{token}`.

### Fixed
- **Admin Settings Write Token**: Preserve the existing `write_api_token` when saving global admin settings with the token field left blank.

## [0.6.3] - 2026-11-26

### Fixed
- **Subscription QR Code & Import Actions**: Bind the QR popover strictly to the active target format (`Clash / Mihomo`, `Sing-box`, `Base64 / URI`) with a clear format badge, target-locked client deep-link buttons, an optional HTTPS URL vs client scheme (`clash://` / `sing-box://`) QR mode toggle for Clash and Sing-box, and non-blocking click-to-toggle popover placement.

## [0.6.2] - 2026-11-25

### Fixed
- **Default Google Routing**: Route core Google service and client region-check domains (`google.com`, `googleapis.com`, `gstatic.com`, `googleusercontent.com`, `gvt1.com`, `gvt2.com`, `withgoogle.com`, `ggpht.com`, `google`, `ai.google.dev`, `g.co`, `goo.gl`) through the main proxy before CN direct rules in both Clash/Mihomo and Sing-box subscriptions, preserving ad, QUIC, STUN, and custom direct rule precedence.

## [0.6.1] - 2026-11-10

### Fixed
- **Country Detection**: Prefer explicit location names and standalone country abbreviations over flag emoji; recognize U.S. and avoid matching US within other words.

## [0.6.0] - 2026-11-10

### Added
- **AnyTLS**: Import AnyTLS links and Sing-box outbounds, and export Sing-box outbounds and Base64 share links.
- **Subscription Security**: Add a visible subscription link reset control with confirmation.

### Changed
- **Source Deletion**: Preserve source and node records in the database while hiding deleted sources from normal operations. Recovery is performed by database operators; no recycle-bin UI is provided.
- **Sing-box**: Generate one modern configuration using rule actions and remote rule sets. Rule sets are downloaded via the proxy; official 1.12.0 and 1.14.4 clients were tested. XHTTP nodes are omitted where the target format cannot represent them.

### Upgrade
- Back up the database before upgrading; startup adds soft-deletion columns to sources. First-time Sing-box startup requires a working proxy and access to its rule-set downloads.

## [0.5.1] - 2026-11-10

### Fixed
- **Subscription Export**: Restore Sing-box and Base64 node generation for the flattened node format used by the subscription API, while retaining support for nested node configurations.

## [0.5.0] - 2026-11-10

### Added
- **Account Appearance**: Save light, dark, or system appearance per user and synchronize it across devices.
- **Source Ownership**: Distinguish the private owner or platform ownership from the user who created a source.

### Fixed
- **External Identities**: Show linked providers in user administration and handle Authentik reverse-proxy identity headers.

### Changed
- **Source API**: Replace source `user_id` with `owner_user_id` and `created_by_user_id`. Historical creators remain unknown when they cannot be established.
- **Subscription Tokens**: Retire the legacy global token and prevent manually chosen user tokens. Existing administrator personal tokens remain valid. Anonymous shared subscriptions remain available when token enforcement is disabled.
- **Shared Sources**: A shared source must be enabled globally and for the user to contribute nodes or usage; globally disabled sources are hidden from the user view.

### Upgrade
- Back up the database before upgrading. Startup migrates source ownership and removes the old global token setting. Private sources without a valid owner stop the migration for manual review. Rolling back to an older application requires restoring a compatible database schema and, if needed, the backup.

## [0.4.0] - 2026-11-10

### Changed
- **Python and Dependencies**: Require Python 3.14 or later and use a reproducible uv lockfile, with an exported pip requirements file.
- **Passkey Verification**: Require an explicitly configured origin and verify origin, RP ID, credential identifiers, user presence and signature counters. Existing deployments must review passkey counters and configure `WEBAUTHN_ORIGIN` before upgrading.
- **UTC Timestamps**: Use timezone-aware UTC values. Existing PostgreSQL deployments must follow the UTC migration instructions before starting this version.
- **Frontend**: Pin Vue to 3.5.39.

### Fixed
- **Package Build**: Configure Python package discovery and modern license metadata.
- **Kubernetes Example**: Remove the hard-coded database connection from the deployment manifest.

## [0.3.6] - 2026-11-10

### Fixed
- **Passkey Site Identity**: Clarified the service name supplied during passkey registration and added Open Graph site metadata to the home and login pages.
- **Apple Touch Icon**: Added a dedicated 180 × 180 icon for Apple devices.

## [0.3.5] - 2026-11-10

### Fixed
- **Authentik SSO Redirect & Callback Gateway**: Fixed third-party login navigation from static `/` to the dedicated `/outpost.goauthentik.io/start?rd=/api/auth/sso/callback` initiation pipeline.
- **SSO Callback & Session Issuance**: Added backend `/api/auth/sso/callback` handler extracting authenticated identity from Authentik, automatically mapping the administrator identity, issuing local sessions, and safely landing users onto the main dashboard without looping.

## [0.3.4] - 2026-11-10

### Added
- **Clean URL Routing**: Removed `.html` suffix across all routes and UI navigation. Direct access to `/login` serves authentication portal; legacy requests to `/login.html` and `/index.html` permanently 301-redirect to clean endpoints.
- **Passkey Hard Quota (5 Max)**: Strict enforcement allowing a maximum of 5 Passkeys per user with detailed audits on credential name, creation timestamp, and last verification time.
- **Self-Service Third-Party SSO Binding/Unbinding**: Users can bind or unbind Authentik SSO from their security center with anti-lockout prevention (prohibits unbinding if no password and no passkeys exist).

### Changed
- **Unified Single-Page Login**: Removed tabbed navigation (`账号密码` / `通行密钥` / `新用户注册`). Password authentication forms the primary card, with Passkey and Authentik SSO neatly displayed below as dedicated one-click option cards.
- **Closed Public Registration**: Completely closed self-registration endpoints (`POST /api/auth/register` returns 403 Forbidden). Accounts are managed and provisioned exclusively via administrator dashboard.

## [0.2.2] - 2026-11-09

### Added
- **Traffic Usage & Billing Cycle Extraction**: Extract cycle reset days (e.g. `29 天后重置`) and remaining quota from subscription text/headers.
- **Enhanced Traffic Visuals**: Card progress bar and percentage display clarifying 0 B usage upon monthly quota resets.
- **Automated Gitea & Infra GitOps Pipeline**: Integrated with personal `infra` deployment repository. Pushing tags triggers automatic building and K3s rollout via `watch.sh`.
- **Zero-Config Localhost & SQLite Support**: Seamlessly runs on localhost or single container with automatic SQLite fallback when no PostgreSQL is provided.

## [0.2.0] - 2026-11-09

### Added
- **Multi-Target Kernel Distribution**: Native support for Mihomo/Clash (`?target=clash`), Sing-box (`?target=sing-box`), and Universal Base64 (`?target=base64`).
- **Subscription Hash Security Token**: Secure hashed subscription endpoint `/c/{token}?target={target}` preventing random internet probing.
- **Read/Write Security Settings**: Built-in modal and API (`/api/settings`) to configure token enforcement, API management keys, default targets, and update intervals.
- **Clean Light Theme**: Default Apple/Tailwind white theme with smooth dark/light mode toggle and `localStorage` persistence.
- **PWA Service Worker Cleanup**: Automatic detection and unregistration of legacy Sub-Store offline service workers.

### Changed
- Standardized project structure for GitHub open-source release with MIT License and Semantic Versioning.
- Upgraded ingress routing on WSL host to support direct `/c/{token}`, `/sub/{token}`, and `/download/*` bypass for client updaters.

## [0.1.0] - 2026-11-09

### Added
- Initial release of `sub-egress`.
- High-performance FastAPI backend with PostgreSQL 18 persistence.
- Binary single-selector rule model (`DIRECT` for China/LAN, `PROXY` for foreign traffic).
- Boundary-isolated dynamic groups:
  - `[动态·日区]` (Japan lowest latency, strict zero cross-region hops).
  - `[动态·家宽]` (US clean residential IP failover).
  - `[动态·全局]` (Global disaster recovery failover).
- Direct physical passthrough node flattening (56+ nodes).
- Web dashboard with Vue 3 and Tailwind CSS.
- Kubernetes K3s deployment manifest.
