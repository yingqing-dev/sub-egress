# sub-egress 设计系统（Apple HIG 浅色极简方向）

> 设计理念与参考来源对齐 `yingqing-dev/yingqing-demo#1`：以 **Apple Human Interface Guidelines** 的层级、留白与材料感为主气质，吸收 **Fluent 2** 的 4px 间距节奏；克制动效，拒绝“盒子套盒子”的模板线框感。

## 1. 核心原则
- **表面层级取代边框**：主画布 `#f5f5f7` → 浮层卡片 `#ffffff`（极柔阴影）→ 内嵌微表面 `rgba(29,29,31,0.035)`。避免 `1px` 灰框里再套 `1px` 灰框。
- **知道什么时候不动**：整页最多保留 **1 处有目的的动效**（如中转拓扑激活态的微光流向），尊重 `prefers-reduced-motion`。
- **真实数据驱动**：状态色（健康/待测/异常）、版本号、跳板与落地数量均来自真实 API 与规则逻辑，不写死展示数据。
- **克制用色**：系统蓝 `#0071e3` 仅用于主操作、激活态和焦点环；大面积保持中性灰白呼吸感。

## 2. Token 规范（定义于 `apps/web/src/style.css`）
| 分类 | Token | 浅色值 | 深色值 | 用途 |
| :--- | :--- | :--- | :--- | :--- |
| 背景 | `--bg` | `#f5f5f7` | `#0b0c10` | 全局画布 |
| 表面 | `--paper` | `#ffffff` | `#1c1c1e` | 主浮层卡片 |
| 侧栏 | `--rail` | `rgba(245,245,247,0.78)` | `rgba(22,22,26,0.78)` | 毛玻璃侧栏 |
| 微表面 | `--surface-subtle` | `rgba(29,29,31,0.035)` | `rgba(255,255,255,0.05)` | 无边框内嵌块 |
| 文本 | `--ink` / `--muted` | `#1d1d1f` / `#6e6e73` | `#f5f5f7` / `#a1a1a6` | 主次文本 |
| 品牌 | `--accent` / `--tint` | `#0071e3` / `rgba(0,113,227,0.10)` | `#2997ff` / `rgba(41,151,255,0.18)` | 激活态与主按钮 |
| 语义 | `--ok` / `--warn` / `--bad` | `#168a4d` / `#c07210` / `#cc2d26` | `#32d74b` / `#ffd60a` / `#ff453a` | 健康状态 |
| 阴影 | `--shadow-card` | `0 1px 2px rgba(0,0,0,0.04), 0 6px 20px rgba(0,0,0,0.03)` | `0 1px 2px rgba(0,0,0,0.4)` | 卡片浮层 |
| 圆角 | `--radius-lg` / `--radius-md` | `18px` / `12px` | 同左 | 面板 / 控件 |

## 3. 不该怎么做
- 不在大容器和子元素上同时叠加 `1px` 边框。
- 不在主页面堆砌流光边框、霓虹、粒子、3D 卡片。
- 不让同一排快捷入口卡片因长短不一发生单双行错落。
- 不让 `0 / N` 或异常状态以纯黑无警示方式显示。

## 4. 参考资料
- Apple Human Interface Guidelines: https://developer.apple.com/design/human-interface-guidelines/
- Microsoft Fluent 2 Layout: https://fluent2.microsoft.design/layout
- Material 3 Layout: https://m3.material.io/foundations/layout/understanding-layout
