# 开发与验证

- 使用 `.tool-versions` 和根 `package.json` 固定的 Bun。执行 `bun install --frozen-lockfile`，依赖变更同步更新 `bun.lock`，依赖声明放在实际使用它的包。
- `bun run check` 检查 TypeScript 与 Vue，`bun run build` 包含类型检查和静态资源构建。`bun run dev` 启动回环开发入口，不用于生产。
- `bun run test` 运行 Bun 测试。准备 PostgreSQL 18 开发库，连接要求见 README，测试使用随机 `check_` Schema 并在结束后清理。不得使用生产库代替测试库。
- `bun run dev:ui` 启动独立 SQLite 示例库和 Vite 热更新。`bun run build:aot` 后使用 `bun run check:sqlite` 验证无源码首装、分享隔离和重启。
- 涉及认证、迁移、订阅和用户隔离的改动要验证实际行为。前端验证资源路径与响应；保留可用的站点图标和 Apple 触屏图标。
- 策略组 `icon` 仅使用无凭据 `https://` 链接，优先选用透明背景 PNG 以兼容 Clash、FlClash 与 Stash。图标源优先采用中国大陆可稳定直连的公开镜像（如 `https://registry.npmmirror.com/@lobehub/icons-static-png/latest/files/light/<name>.png`），避免直接依赖国内易超时的海外 CDN；仅在公共图标库缺失时再考虑自绘或自有图床。
- 不把本机路径、个人部署参数、真实令牌和账号数据写入示例、测试、提交或日志。
