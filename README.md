# sub-egress

将共享和个人订阅源汇总为设备配置。用户用同一个 `/c/{token}` 地址刷新订阅，服务按账号授权、启用状态和分流规则生成 Clash、FlClash、Stash、Sing-box 或 Base64 输出。

## 开发和测试

使用 Node.js 24、pnpm 9.15.5 和 PostgreSQL 18。在 `127.0.0.1:15432` 提供独立开发库 `sub_egress_dev`，同名角色需要创建 Schema 的权限。通过环境变量 `SUB_EGRESS_DEV_PASSWORD` 提供密码，不要连接生产库。

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm test
pnpm dev
```

访问 `http://127.0.0.1:8100`。开发入口只监听回环地址，在空的 `sandbox` Schema 中创建示例账号和节点，默认免密进入。不要将开发入口放在公网反向代理后。测试使用独立的临时 Schema。

## 生产运行

生产入口为 `apps/api/src/production.ts`。需要独立的 PostgreSQL 数据库，且必须已有账号；服务不会自动创建生产管理员。迁移前先阅读[数据库和运行说明](docs/typescript/README.md)。不要把旧库直接用作新版数据库。

1. 以 `.env.example` 为模板在本地创建 `.env`，设置 `DATABASE_URL` 和不带末尾斜杠的 `PUBLIC_ORIGIN`。后者必须是 HTTPS 地址。
2. 运行 `docker compose up -d --build`。默认绑定 `127.0.0.1:8000`，通过 `GET /health` 检查数据库连接。
3. 反向代理保留原 Host、路径和查询参数，不记录带令牌的请求地址。保持域名与订阅令牌不变，设备无需重新订阅。

Kubernetes 部署示例见 [k8s/deployment.yaml](k8s/deployment.yaml)。将镜像改为已构建并可拉取的版本，按 [Secret 模板](k8s/secret.example.yaml) 通过部署平台提供配置。示例使用 ClusterIP，不会自动配置公网入口。

## 代码导航

| 路径 | 职责 |
| --- | --- |
| [apps/api](apps/api/src) | Hono API、认证、订阅分发、同步与测活 |
| [apps/web](apps/web/src) | Vue 工作台、设备订阅与管理界面 |
| [packages](packages) | 协议解析、配置生成、契约、数据库和共享组件 |
| [docs](docs) | [策略组关系](docs/clash-group-dag.md)、[订阅兼容性](docs/订阅格式与兼容性.md) |

历史版本见 [CHANGELOG](CHANGELOG.md)。许可证：[MIT](LICENSE)。
