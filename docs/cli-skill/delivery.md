# sub-egress 2.4.0 CLI 与 Skill 实施报告

2026-12-29 · 基线 8de853f · 发版前验证记录

## 交付与行为变化

- [命令清单](../../packages/contracts/src/commands.ts)驱动离线帮助、Skill 命令索引和服务端能力发现。[纯客户端入口](../../apps/cli/src/main.ts)与[完整入口](../../scripts/entry.ts)共享 CLI。完整版继续支持无参数启动和 --no-open，显式管理命令只请求 HTTP API。两种包安装后同名，互换前检查本机占用。
- [登录与客户端](../../apps/cli/src/client.ts)按 profile 绑定 API 密钥、源站和账号。旧服务支持基础读取。业务输出按字段投影，退出码见[操作指南](usage.md)。[业务命令](../../apps/cli/src/actions.ts)覆盖节点、来源、路由、订阅组与地区操作。测活前核对源版本，[接口解析](../../apps/api/src/resources.ts)优先处理明确节点列表，避免将列表当成空条件。
- [地区与摘要 API](../../apps/api/src/agent.ts)使用[现有鉴权](../../apps/api/src/auth.ts)与[订阅生成入口](../../apps/api/src/api.ts)。[构建器](../../packages/builders/src/index.ts)在序列化前提供组信息。摘要包含组引用、首选项和成员数，节点首选使用匿名标识。[共享地区表](../../packages/contracts/src/regions.ts)供构建器和工作台使用。
- [数据库条件更新](../../packages/database/src/index.ts)比较 SQLite 原始文本或 PG JSONB 与读取快照。[平台表单](../../apps/web/src/PlatformSettings.vue)随草稿保存配置版本，出现冲突时展示发生变化的字段并保留输入。兼容旧客户端无条件 PUT，这类调用仍可能覆盖其他写入。
- [随包技能](../../apps/cli/skills/sub-egress/SKILL.md)包含安装、来源、路由、地区与错误处理说明。[技能安装器](../../apps/cli/src/skill.ts)记录文件摘要，遇到手动修改保留现场。[更新器](../../apps/cli/src/update.ts)支持同版本切换、离线目录和校验回退。[工作台安装入口](../../apps/web/src/CliAccess.vue)生成安装指引，按需查询发布附件。[安全页](../../apps/web/src/Security.vue)修正了个人令牌只读的误导说明。
- [构建脚本](../../scripts/build-cli.ts)、[Unix 安装器](../../scripts/install.sh)、[Windows 安装器](../../scripts/install.ps1)、[流水线](../../.github/workflows/aot.yml)覆盖 macOS ARM64 与 Linux x64 双发行包、Windows x64 纯 CLI。根版本、说明、变更记录和部署示例同步为 2.4.0。可执行文件和清单位于 dist/release，本次另在 dist/2.4.0 生成五份离线 ZIP 和 SHA256SUMS。

## 验证记录

| 检查 | 结果 |
|---|---|
| Bun 1.5.0，冻结安装、常规类型检查与 build:packages | 通过，构建阶段有 Vite 主包体积和 Bun reflect-metadata 编译警告 |
| bun run test，bun test --aot ./apps ./packages | 两轮各 69 项通过、709 次断言。使用临时 SQLite 和 WSL 独立 PostgreSQL 18 容器 |
| [管理接口与 CLI 回归](../../apps/api/src/agent.test.ts) | 两库并发写入仅一次成功，过期草稿冲突，普通成员隔离，四类客户端摘要与真实订阅逐组比对。CLI 单源刷新使用模拟上游，旧版只读和计划过期均覆盖 |
| [安装切换](../../scripts/check-cli.ts)、[独立服务](../../scripts/check-sqlite.ts) | Mac 和 WSL Linux 均通过。含真实二进制跨版本登录与确认、服务占用拦截、切换、冲突、校验失败、回退、首装、五种格式、重启和分享隔离 |
| Windows x64 | Mac 交叉编译后在 Windows 临时目录验证 PowerShell 安装、版本、指定目录 Skill 安装与状态、离线更新检查。后台自替换和真实线上升级待验证 |
| Chrome | 1280 和 390 像素宽度检查、两类提示词复制、令牌入口、模拟发布清单通过。修复文档页网格溢出 |
| Docker 与离线包 | WSL 镜像构建、/health、/api/version 和首装资源通过。临时服务和 PG 容器已停止并确认移除。五个二进制摘要和 ZIP 完整性逐一核验 |

测试脚本向更新子进程显式传递隔离的 Skill 目录，并校验安装路径。

## 验收范围

相对评审稿增加了离线 --from 更新、同路径服务占用回归及独立 ZIP。Windows 按计划交付纯 CLI。Agent 操作通过实际 CLI、Skill 文本和自动化用例核对，尚缺独立新会话的自然语言验收。GitHub Actions、公开下载和线上发布需要正式发布后核对。回退步骤见[操作指南](usage.md)。
