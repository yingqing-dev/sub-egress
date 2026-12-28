# 平台地区选择器

以“加台湾策略组”为例。先执行 regions list 和 nodes list --region TW。地区设置影响整个平台，节点数量只属于当前账号。高级、手动和拨号节点不参与普通地区优选。

执行 regions enable TW 预览。退出 10 时核对实例、账号、before、after、scope 和 warnings。用户已明确授权且差异完全吻合时，用返回的计划 ID 执行同一命令并追加 --confirm PLAN。计划十分钟有效。关闭地区用 regions disable CODE。从通配切换到显式列表会影响以后新增地区，需要用户明确确认这一影响。

检查返回的 verified、generated 和 count。再次运行 regions list 与 subscription inspect --target clash 验证地区组、首选和成员数。已启用但当前账号没有符合条件的节点时，说明可见范围。设备刷新需另有证据。
