# 节点和来源

用 sources list、sources show ID 区分启用、授权、订阅状态及最近刷新。只有明确要求刷新时才执行 sources refresh ID，回读同一来源，报告失败和保留状态。

用 nodes list --region TW 查询普通、高级、手动或拨号节点。测活时从本次列表取 feed、index 和 revision，调用 nodes ping --feed ID --index N --revision N。冲突后重新选择。延迟来自服务器，设备端体验需另行实测。
