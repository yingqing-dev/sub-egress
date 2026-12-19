# 开发与验证

- 使用 Node.js 24 和根 `package.json` 固定的 pnpm。执行 `pnpm install --frozen-lockfile`，依赖变更同步更新 `pnpm-lock.yaml`，依赖声明放在实际使用它的包。
- `pnpm check` 检查 TypeScript 与 Vue，`pnpm build` 包含类型检查和静态资源构建。`pnpm dev` 启动回环开发入口，不用于生产。
- `pnpm test` 运行 Vitest。准备 PostgreSQL 18 开发库，连接要求见 README，测试使用随机 `check_` Schema 并在结束后清理。不得使用生产库代替测试库。
- 涉及认证、迁移、订阅和用户隔离的改动要验证实际行为。前端验证资源路径与响应；保留可用的站点图标和 Apple 触屏图标。
- 不把本机路径、个人部署参数、真实令牌和账号数据写入示例、测试、提交或日志。
