# 架构速查

## 总体结构

- `backend/app/`：FastAPI 后端（SQLAlchemy Async + SQLite/PostgreSQL）。
- `frontend/src/`：Vue 3 + Vite + Tailwind v4 静态前端，构建产物在 `frontend/dist/`。
- `backend/tests/`：后端业务与兼容性测试；`tests/`：仓库级一致性与 `tests/lint/` 门禁测试；`frontend/tests/`：Node 原生单元测试。
- `k8s/`：部署清单示例。

## 后端分层与依赖方向

```
main.py -> api.py (门面/汇总) -> routers/ -> {api_deps.py, builder.py, syncer.py, db.py, oidc.py, auth_webauthn.py, identity_profile.py}
api_deps.py -> {db.py, models.py, security.py}
syncer.py -> {db.py, models.py, parsers/}
db.py -> {models.py, security.py, source_migration.py}
oidc.py -> {identity_profile.py, security.py}
parsers/ -> 仅依赖标准库、第三方库与 parsers/ 内部模块
```

`tests/lint/test_layering.py` 强制校验上述单向依赖，禁止底层模块反向依赖 `api.py` / `api_deps.py` / `routers/` / `main.py` / `syncer.py`。

## 关键入口与不变量

- **核心大文件棘轮**：`tests/lint/length_ratchets.txt` 锁定了存量超 500 行文件（`builder.py`、`syncer.py` 及部分 Vue 组件），只允许拆小、不允许继续膨胀；新文件默认不超过 500 行。
- **路由分层**：`backend/app/routers/` 按域拆分（`auth`、`passkey`、`user`、`admin`、`admin_sources`、`sources`、`source_helpers`、`nodes`、`subscriptions`、`system`）；`api.py` 仅作路由汇总和兼容 re-export 门面。
- **认证与 WebAuthn**：通行密钥（Passkey）依赖 RP ID，禁止为显示名称随意修改 RP ID；OIDC 配置与会话签发在 `oidc.py` / `security.py`。
- **订阅导出**：节点解析在 `parsers/`（Clash YAML、Sing-box JSON、URI），规则与多核配置生成在 `builder.py`。
- **版本一致性**：`pyproject.toml`、`README.md`、`CHANGELOG.md` 等由 `tests/test_version_consistency.py` 校验。
