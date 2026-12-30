# 节点和来源

用 sources list、sources show ID 区分启用、授权、订阅状态及最近刷新。只有明确要求刷新时才执行 sources refresh ID，回读同一来源，报告失败和保留状态。

用 nodes list --region TW 查询普通、高级、手动或拨号节点。测活时从本次列表取 feed、index 和 revision，调用 nodes ping --feed ID --index N --revision N。冲突后重新选择。延迟来自服务器，设备端体验需另行实测。

故障排查先用 sources show ID --human 查看配额、缓存标记和最新记录，再用 sources history ID --limit 10 --offset 0 查看链路。sources probe ID 会访问上游，按已保存链接预检，不写入节点或刷新记录。仅源所有者或共享源管理员可查历史和预检。旧版实例缺少能力时保留基础详情。不要输出私人链接、代理地址或原始异常。

sources list 和 sources show ID 的 downloadMode 是服务器下载策略。用户明确要求修改时执行 sources set-mode ID proxy-first，支持 direct-first、proxy-first、proxy-only、direct-only。优先模式仅在连接故障时切换，代理优先在代理配置缺失或无效时也会直连。需要禁止直连时使用 proxy-only。修改后回读并用 sources probe ID 验证实际顺序。修改策略本身不刷新节点。
