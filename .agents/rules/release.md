# 版本与发布

- 按实际改动选择语义化版本；`package.json` 是运行时版本号的唯一事实源（`/api/version` 与 `scripts/check-sqlite.ts` 直接导入 `package.json`），发布前同步更新 `CHANGELOG.md`，推荐使用 `bun run release <patch|minor|major|x.y.z>` 一键完成版本更新、检查、构建、提交、打标与双远端推送（支持 `--dry-run`、`--no-push`、`--verify-url <url>` 或环境变量 `SUB_EGRESS_RELEASE_URL`）。
- 发布前检查工作区、远端分支和标签、CI、测试、镜像来源、部署目标及回滚方法；不要覆盖其他人的变更。
- GitHub `v*` 标签触发镜像构建；个人线上实例通过 **Gitea Webhook → Dokploy GitOps**（`compose.production.yml`，`main` 分支 `push` 自动触发）构建部署，不再依赖旧定时器或 K3s 发布器。
- 仓库 `docker-compose.yml` 仅用于单机默认卷自部署；`compose.production.yml` 为参数化外置网络生产模板，不得写入私有平台名、网络名、端口或凭据。
- 本机没有 Docker 守护进程；需要临时容器构建时按用户提供的 WSL 主机约定执行。不要提交个人部署凭据或把私有地址写入公共示例。
- 发布后必须主动核对 `gh run list --branch vX.Y.Z`、线上 `/api/version` 与 `/health` 以及受影响的实际功能；如检查失败，报告状态与回滚选择。

- GitHub Actions 仅在 Ubuntu 上做交叉编译，使用 `bun build --compile --target=bun-<平台>`。所有原生 AOT 编译和 AOT 测试均在自有机器执行。发布后按同一标签、同一平台替换原生包及校验文件，工作流重跑只补缺失资产。
