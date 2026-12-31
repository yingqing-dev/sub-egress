# 版本与发布

## 版本语义

- 按 [Semantic Versioning](https://semver.org/) 选择版本号：`patch` 只含缺陷修复、文档与兼容性加固；`minor` 为向后兼容的新行为、界面、CLI 命令或配置项；只有破坏订阅链接、管理 API、数据库或配置兼容性的改动才升 `major`。
- 版本号体现兼容性，不体现改动数量：一批相关改动合并为一个版本发布。不要随改随发，同一天内不要连续发布多个 `minor`；当天后续的小调整并入正在进行的版本或等下一个发布窗口。
- `package.json` 是运行时版本号的唯一事实源（`/api/version` 与 `scripts/check-sqlite.ts` 直接导入 `package.json`），发布前同步更新 `CHANGELOG.md`，使用 `bun run release <patch|minor|major|x.y.z>` 一键完成版本更新、检查、测试、构建、提交、打标与双远端推送（支持 `--dry-run`、`--no-push`、`--verify-url <url>` 或环境变量 `SUB_EGRESS_RELEASE_URL`）。

## 发布前门禁

- 在 `main` 分支、工作区干净，先同步远端并确认没有别人的新提交；不要覆盖其他人的变更，也不要基于过期代码打标签。
- `CHANGELOG.md` 已有目标版本条目且内容非空，写清本次变更；涉及数据库、配置、订阅输出等升级影响时，必须写明升级前备份与回滚步骤。
- 本地已按 README 准备独立 PostgreSQL 开发库并设置 `SUB_EGRESS_DEV_PASSWORD`（或 `.git/local-dev/pg-dev.key`）。`bun run release` 在打标签前会依次执行 `bun run check`、`bun run test`、`bun run build`，任何一步失败都不得发布；目标标签已存在时脚本会拒绝重复发布。
- 涉及认证、订阅、迁移等改动，按 `.agents/skills/sub-egress-validation/SKILL.md` 验证实际行为。
- 发布前检查远端分支和标签、CI 状态、镜像来源、部署目标及回滚方法。

## 发布后证据

- GitHub `v*` 标签触发镜像构建；个人线上实例通过 **Gitea Webhook → Dokploy GitOps**（`compose.production.yml`，`main` 分支 `push` 自动触发）构建部署，不再依赖旧定时器或 K3s 发布器。
- 发布后必须主动核对 `gh run list --branch vX.Y.Z`（CI 与 Docker Publish 通过；发布 GitHub Release 后 Standalone binaries 补齐缺失附件）、线上 `/api/version` 与 `/health`，以及受影响的实际功能。`--verify-url` 只自动核对版本与健康检查。
- 在 PR、提交说明或交付回复中写清：实际执行的检查命令与结果、未覆盖或未验证的范围、失败时的回滚方案。不要把未执行的检查说成通过；`release` 脚本只覆盖本地门禁，CI、镜像与线上功能仍需人工确认。

## 部署与产物约束

- 仓库 `docker-compose.yml` 仅用于单机默认卷自部署；`compose.production.yml` 为参数化外置网络生产模板，不得写入私有平台名、网络名、端口或凭据。
- 本机没有 Docker 守护进程；需要临时容器构建时按用户提供的 WSL 主机约定执行。不要提交个人部署凭据或把私有地址写入公共示例。
- GitHub Actions 仅在 Ubuntu 上做交叉编译，使用 `bun build --compile --target=bun-<平台>`。所有原生 AOT 编译和 AOT 测试均在自有机器执行。发布后按同一标签、同一平台替换原生包及校验文件，工作流重跑只补缺失资产。
