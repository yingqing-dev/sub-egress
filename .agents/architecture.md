# 架构速查

- `apps/api/src/production.ts` 和 `local.ts` 分别配置生产和开发环境，复用 `api.ts` 的 Hono 应用。仅开发入口可以启用本地免密账号和示例数据。
- `apps/web/src/` 使用 Vue、Vue Router、Pinia 和 Vue Query。构建产物位于 `apps/web/dist/`，由 API 进程提供。共享交互组件位于 `packages/ui`。
- `packages/contracts` 定义共享数据契约；`packages/core` 解析订阅参数；`packages/parsers` 解析上游；`packages/builders` 生成配置并编译规则。共享包不得依赖 `apps/`。
- `packages/database` 提供 Drizzle 表定义、来源可见性和 PostgreSQL 连接。`src/import.ts` 从一致性快照导入空库。开发库、测试 Schema 和生产库必须隔离。
- `apps/api/src/auth.ts`、`external.ts`、`passkeys.ts` 管理认证。不要随显示名称修改 WebAuthn RP ID。生产域名、OAuth 回调和 Cookie 安全属性需一致。
- `/c/{token}` 不依赖网页登录。保留历史令牌、格式别名、用户隔离、流量头、HEAD 和策略组名称；同步更新不能破坏用户已有的选择。
