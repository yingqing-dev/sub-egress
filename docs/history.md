# 项目沿革

sub-egress 于 2026-11-09 起步，用来取代早期在客户端本地维护规则的做法。前身项目已归档，不再维护，也没有代码被本仓库继承。

## 前身：clash-rules（2026-07-29，已归档）

- 仓库：[yingqing-dev/clash-rules](https://github.com/yingqing-dev/clash-rules)
- 做法：从本机 Clash Verge Rev 配置目录提取分流规则并脱敏，生成可公开托管的 Rule Provider；配合本地 Clash Verge 的 `Merge.yaml` 全局扩展覆写修补机场订阅。
- 退役原因：补丁只作用于单台设备，多台 Mac 之间无法同步，更新容易翻车；规则黑盒与臃肿的根因在上游订阅，靠客户端抽取脚本解决不了。
- 现状：2026-12-31 归档，仅作历史参考保留，不再接受改动。

## sub-egress（2026-11-09 起）

- 把问题放到服务端：聚合多家订阅源、清洗节点命名，按账号与分流规则生成 Clash、FlClash、Stash、Sing-box 或 Base64 配置。
- 客户端只做二元选择（境内直连、境外走主/副出站），不再需要本地规则抽取脚本。
