# 安装与实例

已有服务器选 cli，本机需要启动服务选 full。两种发行包共用命令和配置。使用 sub-egress update check 查询，显式指定 update --edition full 或 cli 可切换。切到 cli 前安排好本机服务的启动路径。安装后运行 sub-egress skill install 并重新加载宿主。

首次授权由本人在工作台「个人账号 → 订阅与访问令牌」创建 API 密钥，在自己的终端执行 sub-egress login --server https://example.org --profile work 并通过隐藏输入授权。自动化可从已授权的受保护文件重定向到 --token-stdin。禁止把密钥放入参数或对话。logout 解除本地绑定，远端撤销在工作台完成。
