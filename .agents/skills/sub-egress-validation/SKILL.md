---
name: sub-egress-validation
description: 验证 sub-egress 的代码、静态资源或发布前改动，选择与变更相关的检查并报告结果；不负责执行部署。
---

# sub-egress 改动验证

1. 查看实际 diff 和相关入口，识别后端、前端、认证、配置、版本或发布影响；不要假设未执行的检查已通过。
2. 按 README 准备独立 PostgreSQL 开发库，运行 `bun install --frozen-lockfile`、`bun run build` 和 `bun run test`。涉及认证、订阅、数据库时检查现有测试是否覆盖实际行为。
3. 前端或静态资源改动验证资源路径和响应；需要时检查目标浏览器的实际行为。版本改动核对根 `package.json`、`/api/version`、部署示例与 changelog。镜像改动在 WSL 验证默认 Dockerfile。
4. 汇报检查命令、结果、未覆盖项和风险。发布验证按 `.agents/rules/release.md` 执行；本技能本身不授予部署权限。
5. 单文件交付使用 `bun run build:aot`，在无源码的目录启动并验证内嵌资源。`scripts/check-delivery.ts` 仅用于 `PUBLIC_ORIGIN=https://test.invalid`、端口 8000 的隔离实例，`TEST_SUBSCRIPTION_TOKEN` 必须来自临时示例数据。
6. `bun run check:sqlite` 仅使用隔离临时目录和本机 18210、18212 端口。Docker 新装检查配对、卷持久化，现有 PG 检查无回落及历史订阅。`bun run dev:ui` 验证 5173 热更新及 API 代理。
