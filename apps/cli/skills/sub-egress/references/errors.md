# 退出码

0 成功或无需更改。2 参数错误，查看 help。3 需要授权。4 权限不足。5 网络、文件或服务失败。6 不支持该能力，旧实例仅支持基础查询。7 配置、节点版本或计划发生变化，重新读取并预览。8 写入结果待核对，先查询状态，禁止盲目重试。10 仅预览，按授权确认计划。遇到 Skill 文件冲突先保留本地编辑，可用 skill install --dir PATH 导出新版比较。

PROBE_FAILED 表示预检失败，SYNC_FAILED 表示刷新失败并保留缓存，REVISION_CONFLICT 表示来源已变化。UNCERTAIN 时按 nextCommand 查询同一 requestId，禁止自动重发刷新。旧服务上的版本递增不能证明本次请求已执行。
