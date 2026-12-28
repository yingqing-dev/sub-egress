# sub-egress 工作台视觉大改 · 交接文档

> 写给接手的 Agent。读完本文即可开工，无需翻聊天记录。
> 目标：把 `apps/web` 从"Apple 仿制风"彻底改成有辨识度的 **"精密控制台（Precision Console）"** 风格。不只是换变量，而是**版式、层级、组件形态、信息密度**一起改。

---

## 0. 当前进度（第一轮已完成，未提交）

第一轮只做了「换皮」：颜色变量、圆角、按钮形态、少量组件阴影。`git diff --stat` 涉及：

| 文件 | 已改内容 |
|---|---|
| `apps/web/src/style.css` | `:root` / `.dark` 全套变量重写（石墨纸 + 信号橙）、新增 `--font-mono`；侧栏去毛玻璃、导航选中态左侧 3px 橙条；`nav small`、`th` 改等宽大写；输入框改纸面 + 描边；主按钮墨黑 |
| `apps/web/src/manage.css` | `.uiBtn` 胶囊→7px 方角、主按钮墨黑；`.searchBox`/`.filterTabs`/`.badge` 方角化；紫色硬编码清除；`.summaryCard strong` 等宽 |
| `apps/web/src/OverviewPage.vue` | Hero 按钮、拓扑节点卡、流动光点、协议色板 |
| `apps/web/src/Login.vue` | 左侧海军蓝渐变 + 青色 SVG 线路 → 石墨黑 + 橙色 |
| `packages/ui/src/Modal.vue`、`FieldSelect.vue`、`App.vue` | 海军蓝阴影 `#0b2045` → 中性 `#1a1812`；弹窗圆角 20→14 |

`bun run check` 通过。**第一轮的方向用户尚未否定，第二轮在此基础上加深，不要回滚。**

### 仍然存在的问题（就是第二轮要解决的）
1. **版式还是 Apple 那套**：每个页面 = 大标题 + 一堆圆角白卡片 + 卡片里再套灰底卡片（card-in-card），层级靠"框"而不是靠排版。
2. **信息密度偏低**：大留白、大字号统计卡，作为运维控制台显得空。
3. **各页面 `<style scoped>` 里仍有大量独立写法**：硬编码颜色、`border-radius: 9px/99px/16px`、私有阴影，导致页面间不统一。
4. 页面头部只有一个 `h1`，没有上下文（所在分组、状态、操作区）。
5. 状态表达不一致：有的用彩色胶囊、有的用圆点、有的用整块底色。

---

## 1. 设计方向：精密控制台

一句话：**像一台校准过的仪器面板，而不是一个消费级 App。**

关键词：暖石墨纸面、细线网格、等宽读数、墨黑操作、唯一的信号橙。

| 原则 | 具体做法 |
|---|---|
| 用线分层，不用框分层 | 区块之间用 1px 发丝线 + 留白分隔；**禁止 card-in-card**。一个页面最多一层"面板"，面板内部用分割线和小标题组织 |
| 橙色是信号，不是装饰 | 橙色只用于：当前选中、可交互链接、焦点环、开关开启、实时/活跃状态、关键数据条。**一屏橙色面积 < 5%** |
| 墨黑是动作 | 主按钮一律 `var(--ink)` 底 + `var(--paper)` 字；次按钮描边；危险按钮红字描边 |
| 数字即读数 | 所有计数、延迟、端口、版本号、IP、时间用 `var(--font-mono)` + `tabular-nums` |
| 标签是"铭牌" | 分组名、表头、字段标签、小眉标（eyebrow）：等宽、10.5–11px、大写、`letter-spacing: .08–.14em`、`--muted` |
| 方正 | 圆角体系 12 / 9 / 7 / 5，**除头像、状态点外不再出现 `99px` 胶囊** |
| 克制动效 | 只保留 hover 底色、焦点环、侧栏收起动画、拓扑光点。去掉 `translateY` 上浮、`scale` 按压 |

### 参照物（风格锚点，不是抄）
Linear 的密度与排版、Vercel Dashboard 的墨黑按钮与描边、Teenage Engineering 的铭牌标签与橙色信号、Grafana 的读数感。

---

## 2. 设计令牌（已在 style.css，可微调但不要另起一套）

```css
/* 浅色 */
--bg #f2f1ec; --paper #fcfbf8; --rail #ecebe5;
--ink #1c1b18; --muted #74726a;
--edge rgba(28,27,24,.12); --edge-soft rgba(28,27,24,.075);
--surface-subtle rgba(28,27,24,.045); --surface-hover rgba(28,27,24,.075);
--accent #c94416; --accent-hover #a83810; --tint rgba(201,68,22,.10);
--ok #1d7a4b; --warn #946200; --bad #c0262d;（各有 -bg）
--radius-lg 12px; --radius-md 9px; --radius-sm 7px;
--font-mono "JetBrains Mono","SF Mono",ui-monospace,SFMono-Regular,Menlo,monospace;
/* 深色：bg #11110f / paper #1a1917 / ink #edebe4 / accent #ff7a45 */
```

### 第二轮建议新增的令牌（加在 `:root` 和 `.dark`）
```css
--radius-xs: 5px;                 /* 徽标、kbd、小标签 */
--space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px;
--space-5: 24px; --space-6: 32px; --space-7: 48px;
--text-eyebrow: 600 10.5px/1.4 var(--font-mono);   /* 配合 uppercase + .12em */
--text-label: 600 11px/1.4 var(--font-mono);
--text-body: 400 13.5px/1.55 <系统字体栈>;
--text-title: 650 15px/1.3 <系统字体栈>;
--text-display: 750 30px/1.15 <系统字体栈>;       /* h1 */
--grid-line: rgba(28,27,24,.05);  /* 背景细网格；深色 rgba(255,250,240,.04) */
```

---

## 3. 全局版式改造（优先级最高，改一处全站生效）

### 3.1 页面头部 `header`（style.css 中 `main`、`header`、`h1`）
改成三段式：
```
[ eyebrow: 资源管理 / SOURCES          ]   ← 等宽大写，muted
[ h1: 订阅源        ●3 启用 · 0 异常   ] [次按钮][主按钮]
──────────────────────────────────────── ← 1px --edge，下方 24px 留白
```
- eyebrow 可由路由 meta 或 `App.vue` 里已有的导航分组名生成（查看 `App.vue` 的 nav 分组数据，路由 `name` 已是中文）。
- 页面右上的主操作（如"添加订阅源"）应**从面板内移到页头**。

### 3.2 主区背景
`main` 所在区域加极淡的 24px 网格线背景（`background-image` 两条 `linear-gradient`，颜色 `--grid-line`），面板用 `--paper` 盖在上面，制造"图纸"感。注意只加在 `.shell > main` 区域，侧栏保持纯色。

### 3.3 面板 `section`
- 圆角 `--radius-lg`，`box-shadow: var(--shadow-card)`（已是 1px 发丝环）。
- **面板头**统一：左侧 `h2`（`--text-title`）+ 计数（等宽 muted），右侧工具；头部下方 1px `--edge-soft` 分割线，内边距 `16px 20px`；面板体 `20px`。
- 面板内**不再**出现带底色的子卡片；需要分组时用 `border-top: 1px solid var(--edge-soft)` + eyebrow 小标题。

### 3.4 统计条（替代 `.summaryGrid` 四张独立卡）
改成**一条横向读数带**：一个面板，内部 4 列，列间 1px 竖线分隔；每列 = eyebrow 标签 + 等宽大数字（28px）+ 单位/副信息（muted 12px）。去掉彩色图标方块（或缩成 14px 线性图标放在 eyebrow 前）。OverviewPage 底部那条统计已接近这个形态，以它为模板统一 `manage.css` 的 `.summaryGrid/.summaryCard`。

### 3.5 表格
- 行高压到 40px，`td` 内边距 `10px 14px`，默认左对齐（当前全局 `text-align:center` 不适合控制台，数字列右对齐）。
- 行 hover：`--surface-subtle`；选中行：左侧 2px 橙条（`box-shadow: inset 2px 0 0 var(--accent)`）。
- 表头已改等宽大写，保留；表头底线用 `--edge`，行线用 `--edge-soft`。
- `.scroll` 容器给 `border: 1px solid var(--edge-soft)` + `--radius-md`。

### 3.6 状态语言（统一成一种）
`● 文本`：6px 圆点 + 文字，颜色 = 语义色；**不要整块彩色底胶囊**。
- 在线/启用：`--ok`；待测/降级：`--warn`；异常：`--bad`；活跃中：`--accent` 且圆点带 1.6s 呼吸 `box-shadow` 动画（遵守 `prefers-reduced-motion`）。
- 新增全局类 `.status`、`.status.ok/.warn/.bad/.live`，替换 `em.on`、`.badge.green` 等在"状态"语义下的用法。`.badge` 保留给"属性标签"（共享 / 高级 / 标准），形态为 5px 圆角、描边或浅底、等宽 11px。

### 3.7 表单
- 标签改 `--text-label`（等宽大写 muted），输入框 36px 高。
- 开关 `[role=switch]`：改成 32×18 的方角轨道（`--radius-xs`），开启橙色。
- 帮助文字 11.5px muted，错误文字 `--bad`。

### 3.8 按钮体系（`manage.css` `.uiBtn`、`style.css` `button.primary`、各页私有按钮）
| 变体 | 样式 |
|---|---|
| primary | ink 底、paper 字、7px 圆角、34px 高 |
| secondary（默认） | 透明底 + 1px `--edge` 描边，hover `--surface-subtle` |
| soft | `--tint` 底 + `--accent` 字（仅用于"去查看/去配置"类次要正向操作） |
| ghost | 无底无边，muted 字 |
| danger | 透明底 + `--bad` 字 + `--bad` 30% 描边 |
| icon | 30×30，hover 出描边 |
`kbd`（如侧栏 `⌘K`）：等宽 11px、`--radius-xs`、1px 描边 + 底部 2px 描边模拟键帽。

### 3.9 侧栏
- 品牌区：logo 方块改墨黑底 + 橙色图标（或保持橙底，二选一，**全站一致**）；产品名后加等宽版本号小字。
- 导航项高度 34px，图标 16px；选中态保持"纸面 + 发丝环 + 左侧 3px 橙条"。
- 计数徽标改等宽 muted 纯文字（不要灰底圆片）。
- ⚠️ `@media (min-width: 821px)` 里那段收起动画调得很精细（图标中心固定 37.5px、宽度与 padding 配合），**改尺寸时必须同步改那段并实测收起/展开**。

### 3.10 弹窗、下拉
`packages/ui/src/Modal.vue`：圆角 12、头部 eyebrow + 标题 + 分割线、底部操作栏 `--surface-subtle` 底 + 上分割线、阴影 `0 24px 64px rgba(20,19,16,.22)`。`FieldSelect.vue` 下拉同语言。

---

## 4. 逐页改造清单

行数供估工作量。每页都要：清理 `<style scoped>` 里的硬编码颜色/圆角/阴影 → 换成令牌；套用 3.x 的全局形态；删除 card-in-card。

| 页面 | 行数 | 重点 |
|---|---|---|
| `OverviewPage.vue` | 1003 | Hero 改为"系统状态面板"：左侧大号状态行（`● 待测速` + 端口等宽）+ 一句话结论，右侧操作；拓扑图保留点阵画布，节点卡改纸面描边方块，连接线改 1px 虚线、活跃段橙色实线；统计带按 3.4；节点分布条改细条（4px）+ ink 色，仅"最多的地区"橙色；订阅源概况列表用 3.6 状态语言 |
| `Sources.vue` | 1125 | 卡片网格改为**列表/表格视图**（名称、类型徽标、节点数、同步时间、状态、开关），卡片内的灰底"示例节点"子卡删除，改为行内等宽标签；顶部统计用 3.4 |
| `NodeTable.vue` | 702 | 典型控制台表格：延迟列等宽右对齐并按阈值着色（<150 ok / <300 warn / 其他 bad）；协议列用 badge；地区用 2 字母等宽码 |
| `Devices.vue` | 1160 | 设备订阅链接、二维码区域：链接用等宽只读输入 + 复制按钮组；二维码放在描边方框内，下方 eyebrow 说明 |
| `Diagnosis.vue` | 743 | 诊断结果做成"日志/读数"风格：每项一行，左状态点、中名称、右等宽耗时；运行中的项用 `.status.live` |
| `Groups.vue` / `Rules.vue` / `DirectedRules.vue` | 409/300/327 | 规则类列表：规则文本等宽，类型徽标；拖拽/排序手柄用 muted 图标 |
| `Users.vue` | 897 | 表格化；角色用 badge（管理员 = ink 实底，普通 = 描边）|
| `Security.vue` | 1157 | 设置页改"左标签右控件"的两栏表单行（每行下分割线），代替一块块卡片 |
| `PlatformSettings.vue` / `PersonalProfile.vue` / `LinkedIdentities.vue` | 458/160/173 | 同 Security 的设置行版式 |
| `Docs.vue` | 392 | 文档页：代码块 `--surface-subtle` 底 + 等宽 + 左上角语言 eyebrow；接口方法用彩色等宽标签（GET ok 色 / POST accent / DELETE bad）|
| `Login.vue` | 747 | 左侧已改橙色线路，可再加细网格背景；右侧表单按 3.7；`loginHeading > span` 改 eyebrow |
| `App.vue` | 745 | 侧栏（3.9）、⌘K 搜索面板、主题切换弹层（`.themeCards` 预览色块里还有 `#f0f3f9`/`#e7edf7`/`#253248`/`#101a2c` 等冷色，需改暖色）|
| `AccountAvatar.vue` | 47 | 头像底色改 `--surface-hover` + ink 字，或 ink 底 paper 字 |

### 已知仍需清理的硬编码颜色（第一轮未处理）
在 `apps/web/src/*.vue` 中执行下面的命令可得完整清单：
```sh
grep -nE "#[0-9a-fA-F]{3,8}\b|rgba?\(" apps/web/src/*.vue packages/ui/src/*.vue
```
高频残留：`#087153`、`#e1f6ec`、`#ffeadf`、`#9a5b0b`、`#8de1c0`、`#153c32`、`#fff0d4`、`#bfcfe9`、`#b14a2d`、`#6533ae`、`#17396b22`、`#163b7510`、`#14294906`。语义映射：绿系→`--ok/--ok-bg`，橙棕系→`--warn/--warn-bg`，红系→`--bad/--bad-bg`，紫系→ink 或 accent，蓝灰阴影→删除或换 `--shadow-card`。
`style.css` 里 `[role="alert"] { color: #d74848 }` → `var(--bad)`。

---

## 5. 执行顺序建议

1. **全局**（style.css / manage.css / Modal / FieldSelect）：3.1–3.10。改完后所有页面应已"八成像"。
2. **App.vue 侧栏 + 页头机制**（eyebrow、页头操作区）。
3. **Overview → Sources → NodeTable**（用户最常看的三页）。
4. 其余页面按表格顺序。
5. 全局 grep 硬编码颜色，清零或逐个说明保留理由。
6. 深色模式逐页过一遍。

每完成一步截图对比，不要一次改完再看。

---

## 6. 开发与验证

```sh
bun run dev:ui        # http://127.0.0.1:5173 ，自动以 admin 登录，SQLite 示例库在 data/dev-ui
bun run check         # vue-tsc，必须通过
bun run build         # 提交前跑一次
```

无头截图（本机有 Chrome，无 Playwright）：
```sh
C="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
"$C" --headless=new --disable-gpu --hide-scrollbars --window-size=1440,960 \
  --virtual-time-budget=8000 --screenshot=out.png "http://127.0.0.1:5173/sources"
# 深色模式加：--force-dark-mode --blink-settings=preferredColorScheme=0
# 窄屏检查：--window-size=390,844
```
路由路径以 `apps/web/src/main.ts` 为准。`/login` 在 dev:ui 下会被自动登录重定向，要看登录页需 `LOCAL_LOGIN=required bun run dev:ui`。

### 验收清单
- [ ] 无 card-in-card；一屏橙色面积很小，只出现在选中/链接/活跃/关键数据
- [ ] 除头像与状态点外无 `99px` 圆角（`grep -n "99px\|999px" apps/web/src packages/ui/src -r`）
- [ ] 所有数字类信息等宽
- [ ] 硬编码颜色 grep 清零（或列出保留理由）
- [ ] 浅色 / 深色 / 820px 以下移动端 / 侧栏收起 四种状态都截图检查
- [ ] `prefers-reduced-motion` 下无呼吸动画
- [ ] 站点图标与 Apple 触屏图标仍可用（`apps/web/src/assets/`）
- [ ] `bun run check`、`bun run build` 通过

---

## 7. 约束（来自仓库 AGENTS.md 与用户规则）

- 只改视觉层（CSS、模板里的 class/结构），**不改** API 调用、状态逻辑、路由、数据结构。若为页头 eyebrow 需要给路由加 `meta`，属于最小改动，可做。
- 保留已有中英双语注释。
- 文件可能是 CRLF 换行，编辑时保持原换行风格，避免整文件 diff。
- 不提交、不推送，除非用户明确要求；完成后按「实际改动 / 行为差异 / 验证结果 / 未覆盖范围」格式汇报，附前后截图。
- 默认中文沟通。

---

## 8. 进度更新（第二轮结束时）

**已完成**：3.1 页头（眉标 + 分割线）、3.2 网格背景、3.4 读数带（`.summaryGrid`）、3.5 表格基础、3.6 `.status` 全局类（已定义；节点延迟、订阅源同步状态已采用）、3.7 表单标签、3.8 按钮体系、`kbd` 键帽；全部页面 `.vue` 中的硬编码十六进制色已清零（Login 的 SVG/渐变、App 主题预览色块、OverviewPage 协议色板除外，均为有意保留的暖色）；`99px` 在 Overview 等页已换为 `--radius-xs`。

**未完成（接手从这里开始）**
1. `.status` 推广：Users 的"已启用/已禁用"、Overview 订阅源概况、Diagnosis 结果行仍是彩色胶囊。
2. Sources 仍是 2 列卡片网格，只是去掉了灰底子卡；文档中的"列表视图"未做。
3. 3.3 面板头统一分割线、3.9 侧栏品牌区细化、3.10 弹窗/下拉头尾结构未做。
4. Login 页实际表单侧未验证（需 `LOCAL_LOGIN=required bun run dev:ui`）。
5. Security / PlatformSettings 的"设置行"两栏版式、Docs 的接口方法标签未做。
6. 窄屏（390px）与侧栏收起态未逐页复查。

### 8.1 第三轮补充
- 已完成：`.status` 圆点文字推广到 Users 登录状态、Overview 订阅源概况（并将 `.tag` 改为描边等宽）；Diagnosis 健康摘要改读数带、去除 card-in-card；Sources 改为**列表视图**（`.sourceGrid` 为带边框容器，行内 4 列对齐，≤1100px 回落堆叠）；页头分割线收窄到 `main > header`（避免误伤卡片内的 `<header>`）。
- 已知既有问题（改版前就存在，非本轮引入）：≤820px 时整页比视口宽、右侧被裁切；全局 `footer { position:absolute }` 移动端规则会误伤页面内的 `<footer>`（Sources 已用 `position: static` 局部规避）。建议单独排查 `.shell` / `main` 的 `min-width`。
- 仍待办：3.3 面板头分割线、3.9 侧栏品牌区、3.10 弹窗结构、Security/PlatformSettings 设置行版式、Docs 方法标签、登录页表单侧验证。
