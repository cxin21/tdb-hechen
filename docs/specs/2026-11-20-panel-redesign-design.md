# TDB MemoryPanel 面板重设计 · 设计规格

- 文档：docs/specs/2026-11-20-panel-redesign-design.md
- 状态：唯一设计事实源（t2 产出）。上游需求事实源 = docs/specs/2026-11-20-panel-redesign-requirements.md（297 行，R1–R39）
- 已拍板决议：D1 单壳（/ 星图壳 + /legacy 控制台，双向可达）；D2 另起一套 token 但不推翻现有（只改 MemoryPanel/web/src/starmap/theme/tokens.css:5-52 的取值，不重命名、不新增语义键、不删键）；D3 毛玻璃仅限画布已变暗时（star stage：画布 opacity ≤ .22 + blur ≤ .6px），枢纽态必须实心 --surface 胶囊
- 只读素材（本文件不改动它们）：.scratch/panel-redesign-2026-11-20/00-redesign-plan.md、01-data-model.md、02-api-inventory.md、03-existing-ui.md、04-reference-design.md、05-p0-worklist.md；docs/specs/2026-11-10-panel-starmap-redesign.md、docs/specs/2026-11-11-starmap-ui-test-cases.md
- 参考物：D:/TDB/neural-creator-dashboard（PolyForm Noncommercial 1.0.0；**只借参数，不借文件**，逐条取值来源给 file:line）
- 基线（2026-11-20 17:09 亲跑）：cd MemoryPanel/web and pnpm test → 21 文件 / 215 用例全绿；pnpm build → 通过（built in 6.57s，main-Dhys53V9.js 2367.17 kB / gzip 607.70 kB）

本文件只做设计，不含任何代码改动。所有「必须改」的落点都写成 文件:行 + 判据，供实现切片照抄。凡未实测的结论一律标【未验证】。

---

## §0 结论速览

1. tokens 换血：tokens.css:5-52 共 **43 条声明**逐键给值（§1.1/§1.2）。其中 **19 条取 05-p0-worklist.md:27-66 的目标值**、**2 条偏离该表**（--star-dim 改采备选 #7a7e79；驳回新增 --c-build）、**22 条保持不变并给出不动的理由**（尺寸、字体、别名、动效曲线）。
2. 玻璃契约：判定式定义为「**backdrop-filter 只允许出现在选择器以 .starmap-root.stage-star 开头的规则体内，且必须同时存在 .starmap-root.stage-star .fb-canvas 规则把画布压到 opacity ≤ 0.22 / blur ≤ 0.6px**」；派生 A1–A6 六条断言，全部写成可直接落进 vitest 的纯字符串判定（不用正则转义，见 §2.4）。
3. 单壳 IA：/ 与 /legacy 的**子路径集合完全一一对应（各 9 条 + index）**，路由结构零改动；唯一结构改动是 **/legacy index:true 由 WikiPage 换成 ChatMemoryPage**（routes/index.tsx:59）。双向入口各一处：/ → /legacy 用顶栏「旧控制台」（StarmapLayout.tsx:354-361，删掉抽屉头重复的 :635-642）；/legacy → / 在 GlobalHeader 新增「回星图」（GlobalHeader/index.tsx:83 前插入），并按当前 pathname 反向映射回到对应星门（满足 R1 的 8 条路径）。
4. 请求预算：**代码计数 21–24 跳**（不是 9–13），三口径并列见 §4.1；目标 ≤6 跳 / 并发 ≤2 靠 5 刀（去重 2、counts 聚合砍 4、skills 合并砍 2、wiki/code 延后、members 延后）落到 **4–5 跳**，见 §4.3。并发闸复用既有 laneLimit（apiCache.ts:33），不新造闸门。
5. kit 15 组件：11 个已在用，**Gate 与 ScopeBar 是「已建未接线」**（全仓各只被 kit/__preview__/entry.tsx 用到）；本次首次接线 ScopeBar（R30）与 Gate（四朵云入口）。参考面板 10 段 IA 逐段映射见 §5.1，其中 AskBox 明确不做。

---

## §1 token 换血表（tokens.css:5-52 逐键）

### §1.1 表 A：底色 / 文字 / 描边 / 表单 / 尺寸 / 字体（键 1–29）

| # | 键 | 行 | 旧值 | 新值 | 理由 | 参考来源与实测 |
|---|---|---|---|---|---|---|
| 1 | --bg | :6 | #04060d | **#0b0b0c** | 深空蓝底换成中性近黑。蓝底是「科技感」套路色的主要来源（N5-新壳），且它是画布清屏色（CloudCanvas.tsx:99-100 用 getComputedStyle 读 --bg），不换则画布与 CSS 不同源 | 参考 --bg #0d0e0e（neural.css:5，同值用于 html,body neural.css:15）。TDB 再暗两档，保证「最亮一块是星场」（DESIGN.md:177）|
| 2 | --bg2 | :7 | #070b16 | **#131415** | 第二层底（弹层/抽屉压暗）。去蓝后需与 --surface 差 1 档，否则弹层与卡片同色糊成一片 | 参考 --bg-2 #161717（neural.css:5）；取值按 05-p0-worklist.md:31 |
| 3 | --ink | :8 | #e8f1ff | **#ecece9** | 冷白换成中性白，去掉蓝偏。正文主色，改动扩散最广（引用点全仓最多） | 逐字同值 --text #ecece9（neural.css:8）。实测对 --bg #0b0b0c = 16.62:1，对 --surface #151617 = 15.31:1 |
| 4 | --dim | :9 | #7b8db0 | **#a5a6a1** | 次级文字，去蓝并提亮。旧值对 surface 仅 5.59，新值 7.39，同时满足 DESIGN.md:179 的 4.5:1 正文线 | 逐字同值 --text-2 #a5a6a1（neural.css:8）。实测 bg 8.03 / surface 7.39 |
| 5 | --dim2 | :10 | #5a6b8c | **#75766f** | 三级文字（时间戳/计数单位）。**新旧都低于 4.5:1**（旧 3.78 / 新 4.29 on bg；3.49 / 3.95 on surface），故必须写明豁免范围：只许承载「时间的相对量、页码、单位、不可点提示」，不得承载唯一信息（R25 与 §1.4）| 逐字同值 --muted #75766f（neural.css:8）|
| 6 | --line | :11 | rgba(120,170,255,0.16) | **rgba(228,228,222,0.11)** | 描边去蓝，透明度降到 .11 让描边退成「发丝」而不是「框」。它是全仓第二高频引用键，一改所有卡片边界同时变安静 | 逐字同值 --line rgba(228,228,222,.11)（neural.css:7）|
| 7 | --hair | :12 | rgba(120,170,255,0.07) | **rgba(228,228,222,0.06)** | 更弱的发丝线（分隔用）。参考物没有独立 hair 键（neural.css:7 只有 --line 与 --line-2），故按 --line 同色相降 alpha 派生 | 派生自 neural.css:7 色相，alpha 由 .11 降到 .06（05-p0-worklist.md:39）|
| 8 | --panel | :13 | rgba(8,12,22,0.72) | **rgba(28,29,30,0.72)** | 半透明卡底。**只换色相不换 alpha**：alpha 一旦抬高，星点会透到字上（tokens.css:185-198 已有明文判决）| 参考玻璃底 --glass rgba(44,45,44,.5)（neural.css:6）；alpha 保持 .72 的理由见 tokens.css:189-191 |
| 9 | --panel-solid | :14 | #080c16 | **#131415** | 不透明卡底，与 --bg2 同值（弹层与第二层同色系）| 参考 --glass-strong rgba(22,23,23,.9)（neural.css:6）实色化。取值按 05-p0-worklist.md:32 |
| 10 | --field | :17 | rgba(28,42,70,0.35) | **rgba(60,61,60,0.35)** | 表单底。tokens.css:15-16 注释写死「表单底比卡片亮一档」，否则侧卡里 select/datetime 会变成一块死黑。中性格仍未破坏该亮度关系 | 派生：同 --panel 色相提亮一档，alpha 沿用 .35 |
| 11 | --field-focus | :18 | rgba(36,54,90,0.5) | **rgba(78,79,78,0.5)** | 表单聚焦底色，比 --field 再亮一档，与 --focus 环配合 | 派生同族提亮；参考物用 --line-2 rgba(232,232,226,.2) 做聚焦边（neural.css:7,20）|
| 12 | --edge | :19 | 20px | **20px（不变）** | 尺寸键，非色彩。改它会位移所有边缘留白，与本次「视觉语气」目标无关 | 无参考对应；D2 允许改值不代表必须改 |
| 13 | --hud-w | :20 | 296px | **296px（不变）** | 左 HUD 宽度。R25 要求左 HUD 数字项 ≤4（内容层），不靠加宽解决 | 引用点 2（tokens.css:259、:292）|
| 14 | --hud-w-r | :21 | 316px | **316px（不变）** | 右 HUD 宽度。参考右栏宽 clamp(380px,33vw,470px)（neural.css:185）是**浮层**宽度，TDB 右栏是栅格列，直接套会让中栏被挤窄 | 与参考尺寸差异理由见 §5.1 |
| 15 | --card-w | :22 | 380px | **380px（不变）** | 星点卡宽 | 引用点 1（tokens.css:230）|
| 16 | --c-fact | :23 | #7fc8ff | **#acd6e8** | 事实类语义色，降饱和去荧光 | 逐字同值 --cyan #acd6e8（neural.css:9）。实测对 bg 12.68:1 |
| 17 | --c-lesson | :24 | #ffb86b | **#e8b98a** | 教训类暖橙。参考五色板里**没有暖橙档**（neural.css:9 只有 gold/rose/mint/lav/cyan），故按 --gold 向 --rose 插值 8% 得到 | 派生自 neural.css:9 的 --gold #e6cf98 与 --rose #e3b3c4。实测 11.00:1 |
| 18 | --c-pref | :25 | #ff8fc7 | **#e3b3c4** | 偏好类粉，去荧光 | 逐字同值 --rose #e3b3c4（neural.css:9）。实测 10.78:1 |
| 19 | --c-msg | :26 | #7f93bd | **#98a6a1** | 消息类。消息是中性内容，不该占用彩色语义；取 --text-2 色相压到图形档 | 派生自 --text-2 #a5a6a1（neural.css:8），降饱和后作图形色。实测 7.78:1 |
| 20 | --c-doc | :27 | #9fe6c8 | **#ace0cf** | 文档类薄荷 | 逐字同值 --mint #ace0cf（neural.css:9）。实测 13.41:1 |
| 21 | --c-day | :28 | #ffd479 | **#e6cf98** | 日归类金 | 逐字同值 --gold #e6cf98（neural.css:9）。实测 12.88:1 |
| 22 | --c-l0 | :29 | #7f93bd | **#98a6a1** | L0 层色。旧值等于 --c-msg（tokens.css:26 与 :29 旧值同 #7f93bd），这个绑定关系必须保留，否则图例与画布层色脱钩 | 与 --c-msg 同步（关系锚 tokens.css:26,29）|
| 23 | --c-l1 | :30 | #7fc8ff | **#acd6e8** | L1 层色，旧值等于 --c-fact（tokens.css:23 与 :30 同 #7fc8ff），绑定保留 | 与 --c-fact 同步（关系锚 tokens.css:23,30）|
| 24 | --c-l2 | :31 | #ffb86b | **#e8b98a** | L2 层色，旧值等于 --c-lesson（tokens.css:24 与 :31 同 #ffb86b），绑定保留 | 与 --c-lesson 同步（关系锚 tokens.css:24,31）|
| 25 | --c-l3 | :32 | #9fe6c8 | **#ace0cf** | L3 层色，旧值等于 --c-doc（tokens.css:27 与 :32 同 #9fe6c8），绑定保留 | 与 --c-doc 同步（关系锚 tokens.css:27,32）|
| 26 | --ok | :33 | #6ee7a8 | **#6be3ad** | 成功态 | 逐字同值 --green #6be3ad（neural.css:9）。实测 12.38:1 |
| 27 | --warn | :34 | #ffbe5c | **#e8c48c** | 警告态。参考物没有独立 warn 键（neural.css:9 只有 --red/--green），按 --gold 提亮 6% 派生，与 --bad 的红形成可辨对比 | 派生自 neural.css:9 --gold。实测 11.90:1 |
| 28 | --bad | :35 | #ff7b8a | **#ff7385** | 错误态 | 逐字同值 --red #ff7385（neural.css:9）。实测 7.54:1 |
| 29 | --font | :36 | -apple-system,'PingFang SC','Microsoft YaHei',system-ui,sans-serif | **保持不变** | 参考物字体串更全（neural.css:12 含 BlinkMacSystemFont / SF Pro Text / Hiragino Sans GB），但 TDB 主力环境是 Windows（Microsoft YaHei 已覆盖），补这三个字族在 Windows 零收益、在 macOS 可能改变字宽进而位移既有栅格；本次目标不含排版系统替换 | 【未验证】macOS 下两套字体串的观感与字宽差异未实测 |

### §1.2 表 B：kit 语义层（键 30–43）

| # | 键 | 行 | 旧值 | 新值 | 理由 | 参考来源与实测 |
|---|---|---|---|---|---|---|
| 30 | --surface | :39 | #0c1220 | **#151617** | **面板实底**。全站卡的唯一底色（kit.css:11-18 与 discipline.test.ts:45 写死断言 background: var(--surface)）。它是「不许毛玻璃」的物理保证：实底才不透星 | 参考 --glass-strong rgba(22,23,23,.9)（neural.css:6）的实色化档位。与 --bg #0b0b0c 差 10 级亮度，够「一层卡」可见又不抢星场 |
| 31 | --surface-2 | :40 | #121a2c | **#1c1d1e** | 第二层卡/表头底。参考 --teal #252626（neural.css:5）偏亮，取两者中间档避免第二层跳成主角 | 派生自 neural.css:5 --teal 与 :6 --glass-strong 之间 |
| 32 | --hairline | :41 | var(--line) | **var(--line)（别名不变）** | 语义别名，D2 禁改语义键；跟随 --line 自动生效 | 别名关系见 tokens.css:41；kit.css 引用 5 处 |
| 33 | --hairline-soft | :42 | var(--hair) | **var(--hair)（别名不变）** | 同上，跟随 --hair | tokens.css:42；kit.css 引用 6 处 |
| 34 | --star-dim | :43 | #66799b | **#7a7e79（偏离 05 表，见 §1.3）** | 暗星（团队可见未挂载）色。05-p0-worklist.md:49 给的是 #6f736e，但实测对 --surface #151617 只有 **3.76:1**，低于 DESIGN.md:179 的「图形 ≥3:1（star-dim 4.38 起）」自定地板；#7a7e79 对 bg 4.77 / 对 surface **4.39:1**，正好过线 | 中性档取自 neural.css:8 --muted #75766f 提亮一档。**改值必须同批改三处注释**：CloudCanvas.tsx:33-34、FiveBodies.tsx:75（05:49 明文要求不许两边不一致）|
| 35 | --layer-l0 | :44 | var(--c-l0) | **别名不变** | 层色语义别名，跟随 --c-l0 | tokens.css:44 |
| 36 | --layer-l1 | :45 | var(--c-l1) | **别名不变** | 跟随 --c-l1（引用点 6，高频）| tokens.css:45 |
| 37 | --layer-l2 | :46 | var(--c-l2) | **别名不变** | 跟随 --c-l2 | tokens.css:46 |
| 38 | --layer-l3 | :47 | var(--c-l3) | **别名不变** | 跟随 --c-l3 | tokens.css:47 |
| 39 | --focus | :48 | rgba(127,200,255,0.55) | **rgba(172,214,232,0.55)** | 焦点环色，取 --cyan 55%。参考物焦点环是实心 2px --gold（neural.css:20），TDB 保持半透明环是因为环要压在两套底色（画布/卡片）上都可读 | 色相同 --cyan #acd6e8（neural.css:9）；环宽与 offset 见 §1.5（现 1px，DESIGN.md:156 要求 2px）|
| 40 | --selection | :49 | rgba(127,200,255,0.22) | **rgba(172,214,232,0.22)** | 选区底色。**目前引用点 0 命中**（全仓没有任何 ::selection 规则，R11 要新建），改值属于「为 R11 预置」 | 色相同 --cyan；22% 由 DESIGN.md:156 明文（selection 22% 层蓝）|
| 41 | --ease-out | :50 | cubic-bezier(0.23,1,0.32,1) | **不变** | 动效曲线。参考物用 cubic-bezier(.2,.8,.2,1)（neural.css:174 主力），差异极小且 discipline.test.ts:63-69 已把 --ease-out 写进断言，改它要连带改测试，收益为零 | 与参考曲线差异 ≤0.03 参数，属噪声级 |
| 42 | --mono | :51 | Consolas,SFMono-Regular,ui-monospace | **不变** | 等宽字族。参考物未定义 mono 键 | 引用点 5 |
| 43 | --overlay | :52 | rgba(3,6,14,0.72) | **rgba(6,6,7,0.72)** | 遮罩去蓝 | 中性同族；alpha 沿用 .72 |

### §1.3 两处显式偏离与一处驳回

**偏离 1：--star-dim 取 #7a7e79，不取 05 表的 #6f736e。**
- 05-p0-worklist.md:49 自己已记「新值 #6f736e 在 #0b0b0c 上约 4.0 比 1，低于 4.38」并给出备选 #7a7e79 与「要么改值要么改注释，不许两边不一致」的裁决口径。
- 本机精算（WCAG 相对亮度公式，非估算）：#6f736e 对 --bg #0b0b0c = **4.29:1**、对 --surface #151617 = **3.76:1**；#7a7e79 对 --bg = **4.77:1**、对 --surface = **4.39:1**。
- 裁决依据：DESIGN.md:179 把 star-dim 的图形地板写成 4.38（旧值 #66799b 实测 4.60 on bg / 4.25 on surface，注释 CloudCanvas.tsx:33-34 与 FiveBodies.tsx:75 也逐字写 4.38）。取 #6f736e 等于**反向放松既有验收线**，违反「不得弱化既有断言」。故取 #7a7e79。
- 连带动作（实现切片必须同批做）：改 tokens.css:43；同批改 CloudCanvas.tsx:33-34 与 FiveBodies.tsx:75 两条注释里的对比度数字；FiveBodies.tsx:99 的 STAR_DIM 常量与 CloudCanvas.tsx:34 的 DIM 常量同批改值（否则画布暗星与 CSS 变量不同源）。

**偏离 2：驳回 05-p0-worklist.md:64 的「新增 --c-build #c3bcf2」。**
- 05 的理由是「现在借用 fact 蓝，是语义缺口」。这个缺口是真的，但 D2（requirements §2.2 :80-85）明文禁「新增语义键」，且 D2 的回滚承诺是「git checkout tokens.css 单文件即回到旧观感」——一旦新增键，9 个引用文件之外还要保证没有消费者依赖新键，回滚面变大。
- 现状影响面：--c-build 若不加，构建类内容仍借用 --c-fact（现状即如此，零回归）。
- 处置：**本期不加**。缺口记进 §6 遗留项，等 D2 复核窗口（下一轮 token 演进）再议。

**保持不变类（22 条）的合并理由**：尺寸键 4 条（--edge/--hud-w/--hud-w-r/--card-w）改动会位移既有栅格，与「视觉语气换血」目标正交；别名键 6 条（--hairline/--hairline-soft/--layer-l0..l3）是 D2 明令不改名的语义层，跟随源键自动生效；动效与字族 3 条（--ease-out/--mono/--font）已进断言或跨平台无收益。

### §1.4 对比度实测总表（本机脚本精算，非估算）

正文地板 4.5:1、图形地板 3:1（DESIGN.md:179）；star-dim 另有自定地板 4.38。

| 键 | 新值 | 对 --bg #0b0b0c | 对 --surface #151617 | 判定 |
|---|---|---|---|---|
| --ink | #ecece9 | 16.62 | 15.31 | 过（正文）|
| --dim | #a5a6a1 | 8.03 | 7.39 | 过（正文）|
| --dim2 | #75766f | **4.29** | **3.95** | **未过 4.5** → 见下方豁免条款 |
| --star-dim | #7a7e79 | 4.77 | **4.39** | 过图形地板 3:1 与自定地板 4.38 |
| --c-fact / --c-l1 | #acd6e8 | 12.68 | 11.68 | 过 |
| --c-pref | #e3b3c4 | 10.78 | 9.93 | 过 |
| --c-doc / --c-l3 | #ace0cf | 13.41 | 12.35 | 过 |
| --c-day | #e6cf98 | 12.88 | 11.86 | 过 |
| --c-msg / --c-l0 | #98a6a1 | 7.78 | 7.16 | 过 |
| --c-lesson / --c-l2 | #e8b98a | 11.00 | 10.13 | 过 |
| --ok | #6be3ad | 12.38 | 11.40 | 过 |
| --warn | #e8c48c | 11.90 | 10.96 | 过 |
| --bad | #ff7385 | 7.54 | 6.94 | 过 |

**--dim2 豁免条款（必须写进实现的注释，否则后续会被当成缺陷）**：
1. --dim2 只许出现在：相对时间（「3 分钟前」）、页码/总数、单位后缀、禁用态说明、不可点提示。
2. **不得承载唯一信息**：任何「只有 --dim2 才说得清」的内容必须同时有 --dim 或 --ink 的等价表达。
3. 已知可接受点：tokens.css:382 .st-legend-lines 用 --dim2 承载 10px 线例文案（图例主体有 --dim 的 label 兜底）。

【未验证】对比度为纯数学计算，实际渲染还受字体渲染/hinting 影响；DESIGN.md:177「最亮一块是星场」需要截图目视（G1/G3），本轮未跑。

### §1.5 R11 配套新增（不属于 token 键，但与换血同批）

| 项 | 现状 | 新增内容 | 落点 |
|---|---|---|---|
| ::selection | 全仓 0 命中 | .starmap-root ::selection { background: var(--selection); color: inherit } | tokens.css 令牌块之后的全局段 |
| :focus-visible | tokens.css:104-110 只有 input/textarea/select 的 :focus，且 outline-offset 为 **1px**（DESIGN.md:156 要求 2px）| 扩到 button 与 [tabindex]:focus-visible，outline-offset 改 2px，保留表单三类的 background: var(--field-focus) | tokens.css:104-110 原位改 |
| tabular-nums | 需逐处确认 | .st-metric-v / .st-pager / 所有计数与时间戳加 font-variant-numeric: tabular-nums | DESIGN.md:181 |

注意：outline-offset 由 1px 改 2px 属视觉微调，现有测试不校验该值，但焦点环外扩 1px 在贴边按钮上可能被裁，实现时须目视 G1 确认。

### §1.6 同源一致性清单（改 token 必须同批的另外 5 处）

这是 05-p0-worklist.md:49 那条警告的落地版：画布用 JavaScript 常量取色，不经 CSS 变量，只改 tokens.css 会出现「图例新色 / 画布旧色」。

| # | 文件:行 | 内容 | 动作 |
|---|---|---|---|
| 1 | MemoryPanel/web/src/starmap/scene/FiveBodies.tsx:69-74 | LAYER_COLOR 硬编码 L0–L3 十六进制 | 改成新值（与 --c-l0..l3 逐字一致）|
| 2 | MemoryPanel/web/src/starmap/scene/FiveBodies.tsx:99 | STAR_DIM 常量 | 改成 #7a7e79 |
| 3 | MemoryPanel/web/src/starmap/scene/FiveBodies.tsx:75 | 暗星对比度注释 | 改成 4.39:1（不是 4.38）|
| 4 | MemoryPanel/web/src/starmap/scene/CloudCanvas.tsx:26-31 | LAYER_COLOR 硬编码 | 同 1 |
| 5 | MemoryPanel/web/src/starmap/scene/CloudCanvas.tsx:33-34 | DIM 常量 + 对比度注释 | 值改 #7a7e79、注释改 4.39 |

**禁改**：tokens.css:385-387 三条画布边色 #4ec9d9 / #f08fa8 / #6fd39a。它们被 MemoryPanel/web/src/starmap/__tests__/galaxy.test.ts:73-80 写死断言（「图例色与画布边色同源」）。换血不得触碰这三行（R12）。

---

## §2 玻璃密度契约（可落成断言）

### §2.1 三条规则（自然语言版，用于评审）

1. **玻璃只在画布已变暗的舞台出现**。全仓 `backdrop-filter` 最多 1 条规则，选择器必须形如 `.starmap-root.stage-star <某类>`。
2. **变暗是玻璃的前置条件，不是伴生效果**。若 `.fb-canvas` 没有被压到 opacity ≤ 0.22 且 blur ≤ 0.6px，则任何玻璃规则都算违规——哪怕它选择器写对了。
3. **枢纽态与云态的浮层一律实心**。`.stage-hub` / `.stage-cloud` 作用域内 `backdrop-filter` 命中数必须为 0；这两个舞台里的胶囊、标签、面板底色只能是 `var(--surface)` 等实色 token，不得写 `rgba()`。

配套两条密度上限（避免一条允许就到处铺）：
4. **blur 只有一档**：`blur(18px) saturate(1.25)`。参考物确有多档（neural.css:156-159 卡片 18px / 标签面包屑 10px / 顶栏 16px / 导航胶囊 12px），本设计**只借 18px 一档**，理由：我方玻璃只能用在星点详情与场景叠层这一层，多档参数会让「密度」失去可判定性，也让 A1 的形态断言退化成枚举。
5. **玻璃不叠玻璃**：`.glass` 内不得再出现 `.glass`。由 DESIGN.md:169「不许半透明卡叠半透明卡」继承，本设计落成 §2.4 的 A6。

### §2.2 舞台状态机（回填需求 §6 的 U7）

需求文档 §6 U7 记「stage 类切换实际触发时机属设计未定」。本设计定：**不新增任何 state，三态全部从现有 URL 参数与选中态派生**。理由：StarmapLayout 已经把 cloud / focus / entered 全部写进 URL（:190-199、:202-217），刷新与浏览器后退可复现；新增 state 会与 URL 形成双源，正是 N5 要消的问题。

判定式（按顺序取第一个成立者，即优先级由上到下）：

```
stage = 'star'   if inCloud
      = 'cloud'  if (focusKey !== null || selected !== null)
      = 'hub'    otherwise

其中 inCloud = Boolean(sm.teamId && sm.activeAgentId && cloudKey && search.get('entered') === '1')
```

**为什么是这个映射（勿按直觉改回）**：`stage-star` = 右栏详情卡浮在已压暗画布上，是玻璃唯一允许的舞台；`stage-hub` 是全屏星场、根本不出现详情卡的态，若把它判成 star，玻璃就会铺满全屏星场——那是密度灾难（用户原话「要，但要遵守密度约定」）。实现与测试已按此锁死：`MemoryPanel/web/src/starmap/scene/stage.ts:24-28`、`MemoryPanel/web/src/starmap/scene/__tests__/stageName.test.ts:7-9`。

既有变量锚点：inCloud 定义 StarmapLayout.tsx:246；focusKey 解析 :118-124；selected :107；cloudKey :112-117。

| 舞台 | 触发动作（用户视角） | 判定变量 | 画布 | 浮层允许玻璃 | 参考对应 |
|---|---|---|---|---|---|
| stage-hub | 首次进入 / 按 Esc 从抽屉退回 / 清空选中 | 三者皆假 | 全亮（opacity 1，无 filter）| **否** | 参考 home-stage 默认态（neural.css:62-67）|
| stage-cloud | 点左 HUD 云行 / 点画布云 / 点星门以外「进入云」按钮 → URL 带 cloud=…&entered=1 | focusKey 或 selected 非空（已选中、未进云）| 由 CloudSideCard 内的 CloudCanvas 承担，外层 .fb-canvas 不渲染 | **否**（CloudSideCard 内部全实底）| 参考 stage-module（neural.css:65,72）|
| stage-star | 画布点一颗星 / 点邻居关系行 / 点聚焦邻居 | inCloud（进云态）| **压暗**：opacity .22 + blur .6px，过渡 .9s | **是**（唯一允许舞台）| 参考 stage-note（neural.css:67）|

**退出条件对称性**：三个舞台都能用 Esc 退回（既有 StarmapLayout.tsx:94-100 已把 Esc 绑到 nav('/')，仅当 activeStation 非空；本期补一条：Esc 在 stage-star 时先清 focusKey 与 selected，不跳路由）。这条补全后，R32「键盘可达」才真正成立。

**未定项（明确留白）**：`stage-cloud` 与 `stage-star` 是否允许同时成立（在云内点一颗星）——本期取「**进云态优先**」，云内点星只更新右栏星点详情、不改舞台。理由：进云态（`stage-star`）本身就是「右栏详情卡出现 + 画布压暗」的那个态，云内点星正是它的一个子场景，再判成 `stage-cloud` 会让画布同时承担压暗与云渲染两个职责，A2 的「必须存在 .fb-canvas 规则」在云内会指向一个未渲染的元素，判定式就失去意义。依据 `MemoryPanel/web/src/starmap/scene/stage.ts:7-10`。【未验证】云内点星的实际交互路径未跑过。

### §2.3 可落地的 CSS 规则（实现照抄这 2 条 + 1 条过渡）

落点：MemoryPanel/web/src/starmap/theme/tokens.css（令牌块之后、脏区之前；**不能放 kit.css**，因为 kit.css 有 discipline.test.ts:36 的零 backdrop-filter 断言）。

```css
/* 舞台压暗：玻璃的前置条件。选 .fb-canvas 是因为它是画布真实 class（FiveBodies.tsx:2022） */
.starmap-root.stage-star .fb-canvas {
  opacity: 0.22;
  filter: blur(0.6px);
  transition: opacity 0.9s ease, filter 0.9s ease;
}

/* 全仓唯一允许的玻璃。删掉这一条即回到全站无玻璃（回滚口径） */
.starmap-root.stage-star .glass {
  background: linear-gradient(160deg, rgba(52, 53, 52, 0.5), rgba(14, 15, 15, 0.7));
  border: 1px solid var(--line);
  border-radius: 16px;
  -webkit-backdrop-filter: blur(18px) saturate(1.25);
  backdrop-filter: blur(18px) saturate(1.25);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 24px 60px rgba(0, 0, 0, 0.35);
}
```

参数逐条来源：`blur(18px) saturate(1.25)` = neural.css:24；`linear-gradient(160deg, rgba(52,53,52,.5), rgba(14,15,15,.7))` = neural.css:22；`border 1px var(--line)` = neural.css:23；`border-radius 16px` = neural.css:10（--radius）与 :23；`box-shadow inset …0 24px 60px…` = neural.css:25；`opacity .22 / filter blur(.6px) / transition .9s ease` = neural.css:66-67。

**两条语气修正（照抄会出问题的地方）**：
- `border-radius` 用 16px，而 TDB 现有 `.station-veil .sheet` 是 14px（tokens.css:195）、`.st-node-full` 是 10px（tokens.css:665）。玻璃只用在「星点详情/场景叠层」这一层，用 16px；**不得把它套到 sheet 上**（sheet 的 14px + 实底是既有视觉基线，改了会与抽屉观感割裂）。
- `box-shadow` 带 `0 24px 60px rgba(0,0,0,.35)` 外投影，而 discipline.test.ts:56-61 只对 **kit.css** 断言「box-shadow 只允许 inset」。tokens.css 不在该测试扫描范围，所以这条外投影合规；但它**不得**进 kit.css，进则测试变红（这正是 A4 要守的）。

### §2.4 断言文本 A1–A6（可直接落进 vitest）

落点建议：新建 MemoryPanel/web/src/starmap/__tests__/glass.test.ts（与 galaxy.test.ts 同级），复用其 `stripComments` 手法。以下每条给「读哪个文件 / 取哪些规则 / 断言什么」。

**A1 —— 玻璃作用域唯一**
- 读：`MemoryPanel/web/src/starmap/theme/tokens.css`（去注释后全文）。
- 取：所有包含 `backdrop-filter` 的声明所在规则的选择器（即每条 `…{ …backdrop-filter… }` 的花括号前缀，取最后一个 `}` 或文件开头之后到 `{` 之间的文本，trim）。
- 断言：每条选择器**都以** `.starmap-root.stage-star` 开头（`startsWith`）。命中数可为 0 或 1；**若为 2 必须是 `-webkit-backdrop-filter` 与 `backdrop-filter` 成对出现于同一条规则**（即选择器去重后仍为 1 条）。
- 反例即违规：`.stk-surface{backdrop-filter:blur(18px)}`、`.stage-hub .glass{…}`、`.glass{…}`（无舞台前缀）。

**A2 —— 压暗存在且达标**
- 读：同上。
- 取：选择器**恰等于** `.starmap-root.stage-star .fb-canvas` 的那条规则体。
- 断言三条同时成立：① 该规则存在（找不到直接失败，不许跳过）；② 体内 `opacity` 的数值 ≤ 0.22；③ 体内 `filter` 的数值匹配 `blur(` 后接小数 ≤ 0.6px（写成解析：取 `blur(` 与 `px)` 之间的数，`Number(x) <= 0.6`）。
- 为什么拆开写：单条正则无法同时表达「存在性 + 数值上限」，且带小数点的转义在 TS 字符串里极易写坏（本项目已有先例）。用「切片 + parseFloat」而不是正则。

**A3 —— 枢纽态与云态零玻璃**
- 读：同上 + `MemoryPanel/web/src/starmap/theme/tokens.css` 的干净版。
- 取：所有选择器**包含** `.stage-hub` 或 `.stage-cloud` 的规则体。
- 断言：这些规则体内 `backdrop-filter` 命中数为 **0**。
- 强化（R16）：这些规则体内 `background` 若写 `rgba(` 或 `hsla(` 判为违规；必须是 `var(--…)` 实色 token 或 16 进制。例外白名单只允许 `var(--field)` / `var(--field-focus)`（表单控件需要半透明，见 tokens.css:15-16 的既有判决），且白名单只对 `input/select/textarea` 选择器生效。

**A4 —— kit.css 零玻璃且断言不放松**
- 读：`MemoryPanel/web/src/starmap/kit/kit.css`。
- 断言：`/backdrop-filter/` 命中 0（**沿用** discipline.test.ts:36 的既有断言，删除或放宽会同时红两条）。
- 附加：kit.css 内 `/filter:\s*blur/` 命中 0（discipline.test.ts:38 已覆盖）；`box-shadow` 全部以 `inset` 开头（:56-61 已覆盖）。本条只做交叉引用，**不新增重复断言**以免两处漂移。

**A5 —— 玻璃参数形态唯一**
- 读：同 A1 的那条规则。
- 断言：取 `backdrop-filter` 的声明值字符串，去空白后**恰等于** `blur(18px)saturate(1.25)`；`-webkit-` 前缀那条同值。
- 理由：杜绝「先加一条 blur(8px) 试试」的渐进污染。多档参数会让 A1 的「唯一作用域」变成「唯一除外一堆特例」。

**A6 —— 玻璃不叠玻璃**
- 读：tokens.css 全文件。
- 断言：`.glass` 的选择器**不得为后代形态**（即不存在 `… .glass … .glass` 这样的选择器）；同时 `.glass` 规则体内 `background` 不含 `var(--surface)` 之外的实底（避免把玻璃当卡片用）。
- 这条是 DESIGN.md:169「不许半透明卡叠半透明卡」的机器化。实践中 `.glass` 只挂在星点详情的**最外层一个**节点上。

### §2.5 与既有断言的冲突排查（实现前必读）

| 冲突点 | 排查结论 | 处置 |
|---|---|---|
| discipline.test.ts:6 `KIT_DIR` 只指 kit 目录，不扫 tokens.css | 玻璃写进 tokens.css **不会**触发该测试 | 无需动；这正是 A1 要补的盲区（R8 要求把扫描扩到 tokens.css，但扩的是**脏区 hex/rgba**判据，不是 backdrop-filter 判据）|
| discipline.test.ts:75 对 kit 下 .tsx/.ts 断言无 backdrop-filter | 玻璃只在 CSS 里，组件不写 style | 无需动 |
| layoutChrome.test.ts:73-77 断言 StarmapLayout 含 `className='st-input'` 与 `className='stk-btn is-ghost is-sm'` | 挂 stage 类只改根 div 的 className 拼接，不动这两串 | 保留即可 |
| layoutChrome.test.ts:58-63 tokens.css 不得含 `.sm-btn`/`.rowitem`/`.sm-link` | 新增的 `.glass`/`.fb-canvas` 选择器不在禁用名单 | 无需动 |
| loginGate.test.ts:32 对 login-gate.css 断言无 backdrop-filter | 另一文件，作用域隔离 | 无需动 |
| **components/KnowledgeGraph.tsx:393 与 :506** `backdropFilter: 'blur(8px)'` 内联样式 | 这是 /legacy 旧页里的**真实存量违例**，不在 starmap 壳内 | **本期不改**（属 outOfScope：MemoryPanel/web/src/ 非本任务写域，且 R15 作用域限定 starmap）。但必须在 §6 遗留项登记，否则「全仓唯一玻璃作用域」的对外表述会失真 |

### §2.6 玻璃密度验收（目视 + 断言双轨）

| 门 | 判据 | 现状 |
|---|---|---|
| G1 hub 态 | 截图内**零模糊**、胶囊实心、画布未压暗 | 【未验证】需实现后截图 |
| G2 star 态 | 画布压暗；面板可见玻璃；文字不被星点穿透 | 【未验证】 |
| G3 换血前后 | 同视角对比，取值生效且无第三套新色 | 【未验证】 |
| 断言 A1–A6 | 全部绿 | 【未验证】尚未写测试 |
| 回滚演练 | 删 `.glass` 一条规则 → A1 命中 0、A2 仍存在（压暗不依赖玻璃）、A5 报「找不到规则」应判**跳过而非失败** | 【未验证】A5 需写成「若玻璃规则不存在则 skip」，否则回滚会让测试红，违背「删一条即回滚」的口径 |

---

## §3 单壳信息架构：/ 与 /legacy 全量路由与双向入口

### §3.1 路由结构结论

`MemoryPanel/web/src/routes/index.tsx:32-73` 现结构**已经满足 D1**：/ 与 /legacy 的子路径集合**完全一一对应**（各 9 条业务路径 + 1 条 index），无缺项、无多余项。所以：
- **不改路由结构**（不加路径、不删路径、不改嵌套）；
- 唯一结构改动：`/legacy` 的 index 落点由 `WikiPage` 换成 `ChatMemoryPage`（routes/index.tsx:59），理由 = 进控制台的默认意图是「看记忆」，而 `HOME_PATH='/wiki'`（ConsoleLayout.tsx:20）是历史遗留的另一处不一致 —— 见 §3.4 的两处一致性说明。

### §3.2 全量路由表（左 / 星图壳，右 /legacy 控制台）

| # | / 子路径 | 组件 | 落点 | /legacy 子路径 | 组件 | 落点 | 关系 |
|---|---|---|---|---|---|---|---|
| 1 | `/`（index:true）| **null**（→ 常驻画布 StarmapLayout 本体：五体星图 + 左右 HUD）| routes:41 | `/legacy`（index:true）| **ChatMemoryPage**（本期由 WikiPage 改）| routes:59 | 两壳**默认落地页**，互不对应但各有意图：/ 看星图，/legacy 看记忆 |
| 2 | `/memory` | MemoryStation | :42 | `/legacy/memory` | ChatMemoryPage | :63 | 对应 |
| 3 | `/soul` | SoulStation | :43 | `/legacy/soul` | SoulPage | :64 | 对应 |
| 4 | `/wiki` | WikiStation | :44 | `/legacy/wiki` | WikiPage | :60 | 对应 |
| 5 | `/code` | CodeStation | :45 | `/legacy/code` | CodePage | :61 | 对应 |
| 6 | `/skills` | SkillsStation | :46 | `/legacy/skills` | SkillsPage | :62 | 对应 |
| 7 | `/team/members` | TeamStation | :47 | `/legacy/team/members` | MembersPage | :65 | 对应 |
| 8 | `/team/agents` | TeamStation | :48 | `/legacy/team/agents` | AgentsPage | :66 | 对应 |
| 9 | `/team/api-keys` | TeamStation | :49 | `/legacy/team/api-keys` | ApiKeysPage | :67 | 对应 |
| 10 | `/settings` | SettingsStation | :50 | `/legacy/settings` | SettingsPage | :68 | 对应 |
| 11 | `*`（壳内兜底）| **null**（留在常驻画布，不跳 404）| :52 | — | — | — | 见 §3.5 的兜底语义 |
| 12 | — | — | — | `*`（顶层兜底）| `<Navigate to='/' replace/>` | :72 | 任何未知路径回落星图壳 |

注：第 7–9 条在 / 侧共用一个 `TeamStation`（内部靠 pathname 分三档），在 /legacy 侧是三个独立页。这是**有意的不对称**（新壳收敛、旧壳保持原状），不要求消除。

### §3.3 双向入口表（各方向只保留一处，位置与理由）

| 方向 | 入口文案 | 控件与位置 | 落点 | 跳转目标 | 理由 |
|---|---|---|---|---|---|
| / → /legacy | 「旧控制台」| `<button className='stk-btn is-ghost is-sm'>`，位于 **顶栏右侧** `.st-top-right`，在「重算星图」之后、用户名之前 | `MemoryPanel/web/src/starmap/StarmapLayout.tsx:354-361` | `navigate('/legacy' + (loc.pathname === '/' ? '' : loc.pathname))` | 顶栏在**所有**星图舞台都可见（含 hub/cloud/star，见 :313 起）。撤离口必须任何时刻可达 —— 这是 R3 唯一化的判据 |
| / → /legacy | ~~「旧控制台」（抽屉头）~~ | ~~`button.stk-btn.is-ghost.is-sm`，抽屉 `.sheet-head-right` 内~~ | ~~`StarmapLayout.tsx:635-642`~~ | 同上 | **删除**。理由：抽屉只在站台打开时出现，撤离口在其余时刻消失；两处并存会让 R3「全仓命中 1」失败。删除后 `layoutChrome.test.ts:73-77` 断言的两串仍由顶栏（`stk-btn is-ghost is-sm`）与团队弹窗（`st-input`，:613/:617）保留，**不破断言** |
| /legacy → / | 「回星图」| `<button>`，位于 **GlobalHeader 右侧**，在「使用说明」（:75-81）之后、`LanguageSwitcher`（:83）之前 | `MemoryPanel/web/src/layouts/GlobalHeader/index.tsx`（新增，插在 :83 之前）| `navigate('/' + <当前页对应的星门路径>)`，映射见下行 | 九个旧页共用同一 Header（ConsoleLayout.tsx:186-193 只渲染一次），**一处即全覆盖**；GlobalHeader 在 / 下不渲染，不会与星图壳抢位置。签名零改动（:51 已有 `useNavigate`）|
| /legacy → / | 同上（路径映射）| 同上 | 同上 | `/legacy/wiki`→`/wiki`；`/legacy/code`→`/code`；`/legacy/skills`→`/skills`；`/legacy/memory`→`/memory`；`/legacy/soul`→`/soul`；`/legacy/team/members`→`/team/members`；`/legacy/team/agents`→`/team/agents`；`/legacy/team/api-keys`→`/team/api-keys`；`/legacy/settings`→`/settings`；其余（含 `/legacy` 本身）→`/` | R1 的 8 条双向路径要求「回到对应星门」而非一律回首页。实现手段：复用 ConsoleLayout.tsx:23-33 的 `PATH_TO_PAGE` 思路反向拼（去掉 `/legacy` 前缀后查表，查不到回 `/`）。**不新增常量**，避免第二份路由事实源 |

**入口控件规格（两处都照此，保证观感一致）**：
- 文案：`旧控制台` / `回星图`（不加英文副标，DESIGN.md:166-173 禁 eyebrow 式双语标签）。
- 类型：/ 侧用 kit 的 ghost 小按钮（`stk-btn is-ghost is-sm`，现状即如此，不改）；/legacy 侧用 tea-component 的 `Button` 默认尺寸 + `type='text'`（与 GlobalHeader 现有「使用说明」同款：:75-81），避免在旧壳里引入 kit 样式（旧壳不吃 tokens.css）。
- 图标：/legacy 侧用 `IconArrowLeft`（返回语义）；/ 侧不配图标（现状 `stk-btn` 无图标位）。
- 无障碍：两处都给 `title` 属性说明去向；**不加 `aria-label`**，因为可见文案已经可读，重复会被读屏念两遍。

### §3.4 两处一致性说明（不修会留下第二事实源）

1. **`HOME_PATH='/wiki'`（ConsoleLayout.tsx:20）与新的 `/legacy` index=ChatMemoryPage 不一致**：前者是「已退役页回落点」，后者是「/legacy 首页」。两者不必然相同，但 `legacyHashToPath` 会把 `workbench` / `guide` / `llm_provider` 等历史 hash 一律导到 `/wiki`（:40-63），于是从历史链接进来的人落到 wiki，手动进 `/legacy` 的人落到 memory —— 同一壳两个默认页。
   - **本期处置：不改 HOME_PATH**（改它会影响历史 hash 兼容语义，且 R2 只要求改 index 落点）。记进 §6 遗留项，等 `/legacy` 整体退役时一并处理。
2. **`PAGE_TO_PATH`（ConsoleLayout.tsx:36-38）只有 3 条**（memory/soul/team 的部分映射），与 `PATH_TO_PAGE` 的 9 条不对称。新增「回星图」时**不依赖 `PAGE_TO_PATH`**，直接从 `location.pathname` 剥前缀查 `PATH_TO_PAGE` 的反向表，避免踩这条既有的不完整映射。

### §3.5 兜底语义（`/` 壳内 `*` → null 的真实行为）

`routes/index.tsx:52` 把 `/` 下的未知子路径映射为 `element:null`，即**留在星图壳里、不渲染抽屉**。这意味着 `/memory/typo` 这类路径不会 404、也不会跳走，用户看到的是「画布还在，但没有抽屉打开」。
- 判为**可接受**：星图壳本身就是可交互的常驻画布（`StarmapLayout.tsx:266-310` 的常规分支），不是空页。
- 本期**不加**兜底提示（不做「路径不存在」的 toast），理由：需要新增全局状态与文案，收益低于成本；记进 §6。

### §3.6 阶段列表（四条实现切片，按依赖排序）

| 切片 | 内容 | 依赖 | 独立可验 |
|---|---|---|---|
| S4-a | GlobalHeader 加「回星图」+ 反向路径映射 | 无 | 是（8 条路径手点）|
| S4-b | 删 StarmapLayout 抽屉头「旧控制台」（:635-642）+ 保留顶栏 :354-361 | 无 | 是（`grep 旧控制台` 命中 1）|
| S4-c | `routes/index.tsx:59` index 落点改 `ChatMemoryPage` | 无 | 是（进 `/legacy` 看到记忆页）|
| S4-d | 顶栏三 SelectBox + CRUD 按钮换 kit `ScopeBar`（R30）| S4-b（同文件，避免同段冲突）| 是（`layoutChrome.test.ts:73-77` 保持绿）|

S4-d 的**断言风险预先声明**：`layoutChrome.test.ts:73-77` 要求 `StarmapLayout.tsx` 源码含 `className='st-input'` 与 `className='stk-btn is-ghost is-sm'` 两串。换 ScopeBar 后：
- `stk-btn is-ghost is-sm` 由顶栏「旧控制台」保留（:354-361），仍命中；
- `st-input` 只出现在团队弹窗（:613/:617），弹窗不在本期改动范围，仍命中；
- 因此换 ScopeBar **不会**破这两条断言 —— 但**前提是 S4-b 只删抽屉头、不动团队弹窗**。这条约束必须写进实现切片的验收。

---

## §4 首屏请求预算

### §4.1 三种口径并列，以代码计数为准

需求文档与素材里并存三种口径，差异必须写明，否则实现无法判断「达标」：

| 口径 | 数字 | 出处 | 计价范围 | 判定 |
|---|---|---|---|---|
| 素材 A | 「星图首屏 13 串行 + 4 并发 ≈ 17」 | .scratch/panel-redesign-2026-11-20/02-api-inventory.md:270 | 只算 loadOverview(13) 与 StarmapProvider 四路(4) | **漏计**：teams/members/agents/块列表 |
| 素材 B | 「首屏 9 个串行请求，超目标 6」 | .scratch/panel-redesign-2026-11-20/03-existing-ui.md:190 | 口径不明，疑似按「用户感知的加载阶段」计 | 不可复算，仅作旁证 |
| 需求文档 | 「首屏 9–13 次」 | docs/specs/2026-11-20-panel-redesign-requirements.md §4 与 R21 | 沿用素材口径 | 作为**判据基线**使用（R21 只用「不增加」）|
| **本设计代码计数** | **21–24 跳** | 逐调用点枚举（见 §4.2）| 从冷启动到星图可交互的**全部** HTTP 往返 | **以此为准** |

为什么本设计取 21–24 而非 9–13：9–13 只数了 `loadOverview` 里的 await 点（10 处）与四层额外 3 跳，**没有数** `backend.ts` 的团队/成员/智能体三跳与 `StarmapProvider` 的块列表两跳。用户真正等待的是全部往返，只数其中一段就会得出「已经接近目标」的错误结论。

### §4.2 逐调用点清单（冷启动、无任何缓存）

| # | 调用 | 落点 | 串/并 | 车道 | TTL | 可否消 |
|---|---|---|---|---|---|---|
| 1 | `teamsApi.list()` | backend.ts:118 | 串（首跳）| — | teamsLoaded 内存短路 | 否（一切依赖它）|
| 2–4 | `membersApi.list(team_id)` × N | backend.ts:120-122 | **并发**（N+1 模式，N=可见团队数，典型 1–3）| — | 无 TTL | **可延后**（见 §4.3 刀 5）|
| 5 | `agentsApi.list(teamId)` | backend.ts:160 | 串（依赖 1）| — | agentsLoadedTeamIds 短路 | 否 |
| 6 | `chatMemoryApi.agentFixed(agentId)` | StarmapProvider.tsx:140 | 串 | — | 无 TTL | 否（块列表是星图输入）|
| 7 | `chatMemoryApi.teamAssets(teamId)` | StarmapProvider.tsx:145 | 串且**条件触发**（仅当 agentFixed 返回空）| — | 无 TTL | 否（但常态 0 跳）|
| 8 | `fetchSoulCard` | overview.ts:274 | 串 | soul | 无（overview 60s 缓存）| **可并入 overview 聚合** |
| 9 | `fetchSoulPersons` | overview.ts:277 | 串 | soul | 无 | **可并入 overview 聚合** |
| 10 | `knowledgeApi.agentFixed(agentId)` | overview.ts:280 | 串 | — | 无 | **可并入 overview 聚合** |
| 11 | `chatMemoryApi.agentFixed(agentId)` | overview.ts:282 | 串 | — | 无 | **可去重**（与 #6 同参同端点）|
| 12 | `fetchMemoryLayer(L0,limit:1)` | overview.ts:286-297 | 串 ×4（逐层 await）| soul | memoryLayerPage 5min | **4→1**（counts 聚合）|
| 13 | 同上 L1 | 同上 | 串 | soul | 5min | 同 #12 |
| 14 | 同上 L2 | 同上 | 串 | soul | 5min | 同 #12 |
| 15 | 同上 L3 | 同上 | 串 | soul | 5min | 同 #12 |
| 16 | `wiki.list(teamId)` | overview.ts:300 | 串 | read | wikiGraph 5min | **可延后**（首屏只作计数）|
| 17 | `code.list(teamId)` | overview.ts:301 | 串 | read | codeStructure 5min | **可延后** |
| 18 | `fetchSkillList(agentId,limit:1)` | overview.ts:306-313 | 串 | read | skillList 60s | **3→1**（合并）|
| 19 | `fetchSkillList(teamId,limit:1)` | overview.ts:315-322 | 串 | read | 60s | 同 #18 |
| 20 | `fetchSkillList(limit:600)` | overview.ts:327-334 | 串 | read | 60s | 同 #18（且 600 超内核 max 100）|
| 21 | `layer(L1,1200)` | StarmapProvider.tsx:205 | **并发 4** | soul | 5min | 改 limit 100（R19）|
| 22 | `layer(L2,140)` | StarmapProvider.tsx:206 | 并发 | soul | 5min | 改 limit 100（R20）|
| 23 | `layer(L3,80)` | StarmapProvider.tsx:207 | 并发 | soul | 5min | 改 limit 100（R20）|
| 24 | `fetchSoulPersons` | StarmapProvider.tsx:208 | 并发 | soul | 无 | 与 #9 同端点 → **去重** |

合计：**21 跳（N=1 时）到 24 跳（N=3 时）**。注意 #24 与 #9 是同一端点同一入参，`apiCache` 的**单飞去重**（resources.ts:103-105）只在并发窗口内合并；`loadOverview` 内部是串行 await，到 #24 时 #9 早已完成、命中 TTL 才会有缓存 —— 但 `fetchSoulPersons` 在 apiCache 里**没有 TTL 条目**（apiCache.ts:21-31 七条 TTL 里无 persons），所以 #24 是**真实重复往返**。这是本设计发现的第 1 个明确浪费点。

### §4.3 五刀消除 → 目标 4–5 跳

目标：首屏 ≤6 跳、并发 ≤2（00-redesign-plan.md:186）。

| 刀 | 手段 | 消除的跳 | 前置 | 本期可否落地 |
|---|---|---|---|---|
| **刀 1 去重** | `loadOverview` 的 #11 与 `StarmapProvider` 的 #6 是同端点同参（`chatMemoryApi.agentFixed(agentId)`）→ 让 `loadOverview` 从入参接收 block，不再自取；#24 与 #9 的 `fetchSoulPersons` → 给 apiCache 加 `soulPersons` TTL 条目并在 overview 里回传 persons | **−2** | 无（纯前端）| **可**（本期）|
| **刀 2 counts 聚合** | 把 #12–#15 四跳换成一个 `POST /api/v1/memory/counts`（内核 `/v3/{conversation,atomic,scenario,core}/count` 四家族已齐备，BFF 未暴露）| **−3**（4→1）| 需 BFF 新增端点（05-p0-worklist.md:165-175 的 S6 第一项）| **不可**（本任务 outOfScope，见 §4.4）|
| **刀 3 skills 合并** | #18–#20 三跳同端点不同入参 → 一次 `limit:100` 拿 agent 维，前端按 `agent_id` 与 `team_id` 分组；**并且** 600 已超内核 max 100（schemas.ts:42），现在就在被内核静默夹到 100 | **−2**（3→1）| 无（纯前端，但需确认返回项含 `agent_id`/`team_id` 字段）| **可**（本期），【未验证】返回体字段完整性 |
| **刀 4 wiki/code 延后** | 首屏左 HUD 只需要「已点亮 / 团队可见总数」两个数；这两个数改为**进入对应星门时**才取（现已在导航时取一次），首屏先渲染 `—`（Gate 组件的 undefined 语义，Gate.tsx:6）| **−2** | 需 Gate 的 `count: undefined` 渲染「—」而非 0 | **可**（本期）|
| **刀 5 members 延后** | `membersApi.list` × N 只为「团队切换器显示成员数」与 `seedDisplayNameCache`；改为**打开团队切换器时**才取 | **−1 ~ −3** | 需团队切换器接受「成员数未知」状态 | **可**（本期），【未验证】团队成员数的展示位是否只此一处 |

**累计**：本期可落地的刀 1/3/4/5 合计 **−5 ~ −9**，把 21–24 降到 **12–19 跳**；**只有加上刀 2（BFF counts）才能到 6 跳以内**。故本设计明确：
- 本期落地刀 1/3/4/5 → 12–19 跳（**仍未达标**）；
- 目标 ≤6 跳 **依赖 S6 后端聚合**，属后续任务（R21 本期只保证「不增加」）；
- 实现切片**不得**为了凑数字而把请求塞进 `Promise.all`：`overview.ts:4-10` 与 `apiCache.ts:82-93` 两处注释都记录了「并发会让内核 15s 超时」的实测，串行是正确选择。

### §4.4 并发 ≤2 的落地路径（复用既有车道，不新造闸门）

现状：`apiCache.ts:33` `new ResourceStore({ maxEntries:400, laneLimit:{ soul:1, read:4 } })`。
- `soul` 车道已经是 **1**（串行），符合要求；
- `read` 车道是 **4**，是唯一超标处。

**落地**：把 `laneLimit.read` 从 4 改为 **2**，改一个数字，位置 `MemoryPanel/web/src/starmap/cache/apiCache.ts:33`。
- 为什么不是 1：`read` 车道承载 wiki/code/skills 三类图数据，全部串行会让「进 wiki 星门」的等待时间翻倍；2 与 DESIGN.md 无冲突，且仍在实测崩溃点（并发 6 撞 15s 超时，apiCache.ts:87 注释）的安全侧。
- 为什么必须改车道而不是新造闸门：`resources.ts:203-225` 的 lane 排队已实现优先级与 inflight 计数，新造一套会与它双源。
- **连带影响**：`read` 车道车道数下降会让 `wikiGraph`/`codeStructure` 的并发取数变慢；因刀 4 已把它们延后到进站时才取，进站场景用户预期本来就有加载态，可接受。

### §4.5 另两处必须收口（R19/R22，与预算同源）

| 项 | 现状 | 目标 | 落点 | 依据 |
|---|---|---|---|---|
| L1 层请求 | `limit: 1200` | `limit: 100` + 回读 `applied_limit` 显示「已截断」 | StarmapProvider.tsx:205 | 内核 `paginationSchema` `limit: max(100)`（schemas.ts:42）；BFF `chat-memory.ts:1097-1100` 只在 `0 < limit <= 200` 时采纳，否则**静默回落 50** —— 1200 实际一直在拿 50 条 |
| 邻居扇出 | 60 节点各打一次 `neighbors(maxN:24)`，全量 `Promise.all` | 收到 `≤4` 并发 | MemoryGraphView.tsx:226-232（真实路径 `MemoryPanel/web/src/pages/ChatMemoryPage/components/MemoryGraphView.tsx`）| 限速 key 120/min（rate-limit.ts:47-48），60 并发一次吃掉一半预算 |

**R19 的「回读 applied_limit」有个硬阻塞**：全仓 `grep applied_limit` **0 命中**（MemoryPanel/src 下确认）。BFF 现在**不返回** `applied_limit`。所以 R19 的判据要么：
(a) 前端按 `items.length === limit` 判「可能被截断」并提示；或
(b) 先让 BFF 补 `applied_limit` 字段。
本设计取 **(a)** 并在 §6 登记 (b)：因为 (b) 落在 MemoryPanel/src（outOfScope），且 (a) 用现有返回即可给出诚实提示（不谎称完整）。**这是对 R19 判据的一处收窄，必须在实现切片的验收里写明**，避免评审按字面「回读 applied_limit」判失败。

**并发≤2 的一处漏洞（诚实边界）**：`backend.ts:120-122` 的 `Promise.all(membersApi.list × N)` 在 `ResourceStore` 之外（不走车道），N=3 时瞬时并发 3。它在首屏第 2–4 跳，早于星图车道启动。若刀 5 落地（延后 members），漏洞自然消失；若刀 5 未落地，则该处是并发 ≤2 的唯一残留违例。【未验证】实际 N 分布未统计。

---

## §5 kit 15 组件与参考面板元素的复用映射

### §5.1 参考面板 10 段 IA → TDB 落点

参考右栏的分段顺序见 `D:/TDB/neural-creator-dashboard/src/neural/Analysis.jsx:203-233`（an-float → an-head → an-title-row → an-status → Metric → Tiles → 全指标 → Insights → Links → AskBox）。逐段映射：

| # | 参考元素 | 参考锚点 | TDB 落点 | 复用组件 | 差异与理由 |
|---|---|---|---|---|---|
| 1 | `an-float` 胶囊（分析概览）+ 模块名 | Analysis.jsx:204 | 右 HUD「星点详情」卡的表头 aside | `Surface` 的 `aside` 位（Surface.tsx:21-37）| 参考是浮起胶囊，TDB 用卡头文字。理由：胶囊是玻璃体系的一部分，hub 态禁玻璃（D3），胶囊会变成实心块反而更重 |
| 2 | `an-head` 分类图标 + 分类名 + 关闭按钮 | :206-209 | `KIND_LABEL` 层名（StarmapLayout.tsx:57-64）+ 层色圆点 | `Surface` + `dotClass(tone)`（kit/index.ts:50）| **不做关闭按钮**：TDB 星点详情是常驻栏位不是浮层，靠 Esc 清选中（§2.2）|
| 3 | `an-title-row` 大标题 + 全名 + 封面 | :210-216 | 星点标题 `st-node-title` + 节点键 | `Surface` 内 `div.stk-sec` | 无封面（TDB 数据无图）|
| 4 | `an-status` 徽章 + 一句状态 + 双动作 | :217-224 | 星点层级徽章 + 「在记忆里展开」/「聚焦邻居」两动作 | `Tag`（Tag.tsx:10）+ 两个 `TinyButton` 风格按钮 | 参考的徽章带英文副标，TDB **不加**（禁 eyebrow）|
| 5 | `Metric` 大数字 + level + delta + 迷你柱 | :225 | 左 HUD「观测对象」的四项计数（对话原文/原子/场景/核心）| `MetricRow`（MetricRow.tsx:12，tabular-nums）| **无 delta、无迷你柱**：TDB 无历史序列，画迷你柱就是编数据 |
| 6 | `Tiles` 四宫格 | :226 | 左 HUD「星云构成」四朵云入口 | **`Gate`（首次接线）** | 参考四宫格是静态数字；TDB 用 Gate 因为它的 `count: undefined → 「—」` 语义正好满足「不知道 ≠ 0」（Gate.tsx:6，直接支撑 R33）|
| 7 | 「全部指标」两列表 | :227 | 无对应 | — | **不做**：TDB 没有「全部指标」概念，四层计数已在 #5 与 #6 覆盖 |
| 8 | `Insights` 左侧 2px 色条卡（tone info/gold/warn/muted）| :228 | 降级/截断提示 | `Note`（States.tsx:30-33，tone dim/warn/bad）| 参考 4 个 tone，TDB 取 3 个；**2px 色条保留**（DESIGN.md:171 允许选中态 2px 条为例外，Note 用左条不违反）|
| 9 | `Links` 四组（⇄ → ← ⋯，每组 ≤14 条 + 「+N」）| :230 | 星点详情的关系行 | `StarDetail` 的 `relations`（StarDetail.tsx:12「点关系行＝把关联星点设为选中，不跳页」）| TDB 只有 3 类边（同会话/同人物/引用归属，StarmapLayout.tsx:580-584），不是 4 组；**保留「+N」折叠**语义 = `Pager` 或直接截断标注 |
| 10 | `AskBox` 常驻输入框 | :232 | 无对应 | — | **不做**（本期）：需要一个能回答「关于这颗星」的后端，不在数据面内。记 §6 遗留 |

另三个参考结构：

| 参考 | 锚点 | TDB 落点 | 决策 |
|---|---|---|---|
| 顶栏固定 64px + 网格三列 | neural.css:34 | TDB 顶栏 `st-top`（StarmapLayout.tsx:313）| **不套**：TDB 顶栏是内容行不是导航栏，改成三列网格会与左 HUD 的宽度变量（--hud-w 296px）打架 |
| 右栏浮层 `right:24px top:76px bottom:20px`，宽 `clamp(380px,33vw,470px)`，slideIn .75s | neural.css:185-186 | TDB 右 HUD 是栅格列（--hud-w-r 316px）| **不套**：浮层会盖住画布右缘的星点。TDB 的 `Stage` 组件（Stage.tsx:30-45）已提供 right 槽位，宽度由栅格决定 |
| ≤760px 变底部抽屉 78vh | neural.css:467 | TDB 无响应式断点（`starmap` 全固定视口）| **不做**：DESIGN.md:202-204 非目标未含响应式，本期不加断点 |

### §5.2 kit 15 组件的使用面与本次接线计划

kit 导出清单 `MemoryPanel/web/src/starmap/kit/index.ts:5-51` 共 15 个可视组件（Stage / Surface / Section / Row / KvList / MetricRow / Pager / Seg / Tag / Dialog / Empty+Note+Skeleton 算一组 / Gate / Legend / ScopeBar / StarDetail）。

| 组件 | 现有使用文件数 | 现状 | 本次动作 |
|---|---|---|---|
| Tag | 22 | 最广 | 无（承接 §5.1 #4 的徽章，已是既有用法）|
| Row | 13 | 广 | 无 |
| Surface | 12 | 广 | 无（承接 §5.1 #1/#2/#3）|
| Note | 12 | 广 | 扩用：承接 §5.1 #8 的降级提示与 R34/R35 |
| KvList | 9 | 广 | 无 |
| Empty | 9 | 广 | 扩用：R36 要求三处空态带 action，Empty 的 `action` 位（States.tsx:8-24）已支持 |
| Skeleton | 8 | 广 | 无 |
| Seg | 8 | 广 | 无 |
| Stage | 4 | 已用（CloudSideCard / SoulStation 等）| **扩用**：把 StarmapLayout 的三态挂在 Stage 上，替手写三栏（详见下方「Stage 的落地约束」）|
| StarDetail | 4 | 已用 | 扩用：承接 §5.1 #9 |
| Dialog | 3 | 已用 | 扩用：R28 的 `window.confirm`（StarmapLayout.tsx:175）改用它，替 `Modal.confirm` 更省（kit 内已有焦点陷阱与 Esc，Dialog.tsx:16-20）|
| MetricRow | 3 | 已用 | 扩用：承接 §5.1 #5 |
| Legend | 3 | 已用 | 无 |
| Pager | 3 | 已用 | 无 |
| **Gate** | **1（仅 kit/__preview__/entry.tsx）** | **已建未接线** | **首次接线**：左 HUD 四朵云入口（替 CLOUD_ORDER 四行 Row，StarmapLayout.tsx:394-466 的「星云构成」卡内部）|
| **ScopeBar** | **1（仅 kit/__preview__/entry.tsx）** | **已建未接线** | **首次接线**：替顶栏三 SelectBox + CRUD 三按钮（R30）|

**Stage 的落地约束（重要，容易做错）**：
- Stage.tsx:20-26 的三条注释是**强约束**：field 固定视口底层；`.stk-stage-ui` 整体 `pointer-events:none`，子块再 `auto`；面板必须实底 `--surface` 禁毛玻璃。
- 因此 Stage **不能**包住整个 `StarmapLayout` 根节点：画布 `FiveBodies` 现在直接挂在 `.st-bg` 里（:268-310），若塞进 `stk-stage-field` 会丢失 `.st-bg` 既有的定位与层级（tokens.css 中 `.st-bg` 相关样式）。
- **正确做法**：Stage 只包 **UI 三栏**（top / left / right），画布留在 Stage 外的 `.st-bg`；`field` 槽位本期**不使用**（传空）。这样 D3 的 `.fb-canvas` 压暗规则不受 Stage 影响（它作用在 `.fb-canvas` 自身）。
- 若实现时发现 Stage 的 `pointer-events:none` 让顶栏按钮不可点，须检查 `stk-stage-top` 是否有 `pointer-events:auto`；kit.css:675-736 已按此写，但**未在 StarmapLayout 场景实测**【未验证】。

### §5.3 术语中文化映射（R24）

| 现状技术词 | 出现处 | 中文 | 依据 |
|---|---|---|---|
| L0 / L1 / L2 / L3 | KIND_LABEL（StarmapLayout.tsx:57-64）、图例 | 对话原文 / 原子记忆 / 场景记忆 / 核心记忆 | `LAYER_ZH` 已存在（StarmapLayout.tsx:386-390 已用它渲染「对话原文 N · 原子记忆 N …」），KIND_LABEL 是漏改点 |
| `block_id` | 多处 | 记忆块 | 与 ScopeBar 的「记忆块」标签一致（ScopeBar.tsx:24-27）|
| `valence` | SoulStation 等 | 情绪倾向 | 需求 R24 |
| 「挂到智能体」四义（R26）| 全仓 | 引用（挂载）/ 复制（Fork）/ 导入（新建）| 需求 R26；三词互斥且都能反推英文动作 |

术语表的**唯一落点**是 `MemoryPanel/web/src/starmap/i18n`（若无则在 StarmapLayout 顶部常量区），**不得**在各页各写一份。

---

## §6 遗留项与未验证清单

### §6.1 本期明确不做（有理由，非遗漏）

| # | 项 | 理由 | 重新评估触发条件 |
|---|---|---|---|
| 1 | 新增 `--c-build` 语义键 | D2 禁新增语义键（§1.3 驳回 2）| 下一轮 token 演进（D2 复核窗口）|
| 2 | BFF `POST /api/v1/memory/counts` / `memory/overview` / `soul/person/search` | 落点在 MemoryPanel/src，本任务 outOfScope；且需内核契约对拍 | 独立后端任务（05-p0-worklist.md:165-175 的 S6）|
| 3 | `HOME_PATH='/wiki'` 与 `/legacy` index=ChatMemoryPage 不一致 | 改它会影响历史 hash 兼容（ConsoleLayout.tsx:40-63）| `/legacy` 整体退役时 |
| 4 | `components/KnowledgeGraph.tsx:393,:506` 的内联 `backdropFilter: 'blur(8px)'` | 属 /legacy 旧页存量，不在 starmap 壳内；改它超出 R15 作用域 | 旧壳退役，或 R15 扩到全仓时 |
| 5 | AskBox（参考面板第 10 段）| 需要能回答「关于这颗星」的后端，不在数据面内 | 有对应检索/问答端点时 |
| 6 | `Stage` 的 `field` 槽位 | 画布须留在 `.st-bg`（§5.2 落地约束）| 画布迁到 Stage 的 field 时（需重做层级）|
| 7 | 响应式断点（≤760px 底部抽屉）| DESIGN.md:202-204 非目标未含；星图壳固定视口 | 有移动端需求时 |
| 8 | `/` 壳内未知路径的兜底提示 | 画布本身可交互，非空页；加提示需全局状态 | 出现真实误用案例时 |
| 9 | BFF 补 `applied_limit` 字段 | 落点在 MemoryPanel/src（outOfScope）| R19 需要精确截断数时（现用 (a) 方案，§4.5）|
| 10 | `--dim2` 提亮到 4.5:1 | 会与参考物 --muted #75766f 脱钩，且 --dim2 只承载非唯一信息（§1.4 豁免条款）| 出现「只有 --dim2 能读」的真实缺陷时 |

### §6.2 未验证清单（一律标【未验证】，不得当成已通过）

| # | 项 | 为什么没验 | 怎么验 |
|---|---|---|---|
| U-A | 换血后的实际观感（G3 换血前后同视角对比）| 本任务只产出设计，未改代码 | 实现后按需求 §5.2 截图 |
| U-B | hub 态零模糊（G1）| 同上 | 实现后截图 |
| U-C | star 态玻璃可见且文字不被星点穿透（G2）| 同上 | 实现后截图 |
| U-D | 断言 A1–A6 | 尚未写 glass.test.ts | 落成测试后跑 `pnpm test` |
| U-E | `laneLimit.read` 4→2 后的实际首屏耗时 | 未实际运行 | 网络面板记首屏时间，与基线对比 |
| U-F | 刀 3（skills 合并）依赖返回体含 `agent_id`/`team_id` | 未读该端点返回体字段 | 抓一次响应确认 |
| U-G | 刀 5（members 延后）后团队成员数的展示位是否只此一处 | 未全量排查 | grep 成员数渲染点 |
| U-H | `Stage` 的 `pointer-events:none` 在 StarmapLayout 场景下顶栏按钮是否可点 | 未实际运行 | 实现后手点 + Tab |
| U-I | 云内点星的实际交互路径（stage-cloud 与 stage-star 是否冲突）| 未跑 | 进云后点一颗星观察 |
| U-J | macOS 下 `--font` 保持现值与参考物字体串的字宽差异 | 无 macOS 环境 | 有环境时并排截图 |
| U-K | `R23` 切 agent 10 次不 429 | 需运行时 | 需求文档 §6 U5 已列为未验证，本设计沿用 |
| U-L | `backend.ts:120-122` 的实际 N 分布（并发≤2 的残留违例规模）| 未统计 | 抓一次首屏网络面板 |

---

## §7 实现切片（照此执行，避免二次返工）

### §7.1 切片顺序与依赖

| 序 | 切片 | 写域 | 依赖 | 独立验收 |
|---|---|---|---|---|
| 1 | **S1a token 换血** | `MemoryPanel/web/src/starmap/theme/tokens.css:5-52` | 无 | 变量名集合 diff 为空；21 文件 215 用例绿 |
| 2 | **S1b 同源一致性** | FiveBodies.tsx:69-74,75,99；CloudCanvas.tsx:26-31,33-34 | S1a | 画布层色与图例层色逐字一致（galaxy.test.ts 仍绿）|
| 3 | **S1c R11 配套** | tokens.css:104-110 原位改 + 新增 ::selection + tabular-nums | S1a | Tab 到每个控件有 2px 焦点环；选区底色生效 |
| 4 | **S3a 舞台三态** | StarmapLayout.tsx（根 div className 派生）| S1a | 三态下 `document.querySelectorAll('[class*=stage-]')` 计 1 |
| 5 | **S3b 玻璃契约** | tokens.css（新增 2 条规则）+ 新建 glass.test.ts | S1a, S3a | A1–A6 全绿；回滚演练（删 .glass）A5 skip 不红 |
| 6 | **S4-a 回星图入口** | GlobalHeader/index.tsx（:83 前插入）| 无 | 8 条双向路径手点 |
| 7 | **S4-b 旧控制台唯一化** | StarmapLayout.tsx:634-646 删 | 无 | `grep 旧控制台` 命中 1；layoutChrome.test.ts 绿 |
| 8 | **S4-c /legacy 默认落地** | routes/index.tsx:59 | 无 | 进 `/legacy` 见 ChatMemoryPage |
| 9 | **S4-d ScopeBar 接线** | StarmapLayout.tsx 顶栏 + 团队切换器 | S4-b | layoutChrome.test.ts:73-77 绿；三键单 store（R5）|
| 10 | **S5-a 请求参数收敛** | StarmapProvider.tsx:205-207（1200/140/80 → 100/100/100）| 无 | 网络面板 limit 数值 + 截断提示 |
| 11 | **S5-b 邻居扇出收敛** | MemoryGraphView.tsx:226-232（加 ≤4 闸）| 无 | 60 节点时并发峰值 ≤4 |
| 12 | **S5-c 车道收敛** | apiCache.ts:33（read:4 → 2）| 无 | 并发峰值 ≤2（members 例外见 U-L）|
| 13 | **S5-d 去重刀 1** | overview.ts（接收 block 入参；加 soulPersons TTL）| 无 | 首屏少 2 跳 |
| 14 | **S5-e 刀 3/4/5** | overview.ts + StarmapProvider.tsx + Gate 接线 | S4-d（Gate 首次接线）| 首屏 12–19 跳 |
| 15 | **S2 脏区清理** | tokens.css:521-668（hex 13→0、rgba 22→0）| S1a | R9/R10 判据；discipline.test.ts 扫描扩到 tokens.css（R8）|

**顺序硬约束**：S1a 必须早于 S2 与 S3b（05-p0-worklist.md:181-188 已定）；S4 与 S1/S3 可并行（不同文件）。

### §7.2 每个切片的验收命令（统一门）

```
export TMP=D:/TDB/td-agemem/.scratch/tmp
export TEMP=D:/TDB/td-agemem/.scratch/tmp
export TMPDIR=D:/TDB/td-agemem/.scratch/tmp
cd MemoryPanel/web
pnpm test      # 基线 21 files / 215 tests 全绿
pnpm build     # 基线 built in 6.57s 通过
```

必须三条独立 export，**不要写成 `export TMP=TEMP=TMPDIR=…`**：bash 里 `export A=B=C` 只给 A 赋值，另两个变量名会被当成字面量拼进值里（实测 `TMP=[TEMP=TMPDIR=/x]`、`TEMP` 仍是 `C:\Users\…\Temp`），esbuild 于是照旧写系统 Temp 并报 `[vite:esbuild-transpile] remove …\Temp\esbuild-…: Access is denied`。若出现 Temp 目录 ACL 错误，按上面三条独立 export 设置（需求 §5.1 :225-233）。

### §7.3 实现时最容易做错的 6 件事（预先声明）

1. **只改 tokens.css 不改画布常量** → 图例新色、画布旧色（§1.6 五处必须同批）。
2. **把玻璃写进 kit.css** → discipline.test.ts:36 立刻红（A4）。
3. **把 `.glass` 挂到 `.station-veil .sheet`** → tokens.css:189-191 既有明文判决被推翻，且 14px→16px 会割裂抽屉观感（§2.3 语气修正）。
4. **删抽屉头时连团队弹窗一起动** → layoutChrome.test.ts:73-77 的 `st-input` 断言失败（§3.6）。
5. **为了凑请求数把串行改并发** → 内核 15s 超时（overview.ts:4-10、apiCache.ts:82-93 两处实测记录）。
6. **把 stage 三态做成新 state** → 与 URL 形成双源（§2.2 明令禁止）；且刷新/后退会丢态。

---

## §8 关键锚点速查

| 主题 | 锚点 | 本文件引用处 |
|---|---|---|
| token 令牌块 | `MemoryPanel/web/src/starmap/theme/tokens.css:5-52` | §1.1 §1.2 |
| token 脏区 | `MemoryPanel/web/src/starmap/theme/tokens.css:521-668` | §7.1 S2 |
| 画布边色（禁改）| `MemoryPanel/web/src/starmap/theme/tokens.css:385-387` | §1.6 |
| 实底禁玻璃明文 | `MemoryPanel/web/src/starmap/theme/tokens.css:185-198` | §2.3 |
| 画布真实 class | `MemoryPanel/web/src/starmap/scene/FiveBodies.tsx:2022` | §2.3 A2 |
| 舞台派生变量 | `MemoryPanel/web/src/starmap/StarmapLayout.tsx:107,118-124,246` | §2.2 |
| 旧控制台（保留处）| `MemoryPanel/web/src/starmap/StarmapLayout.tsx:354-361` | §3.3 |
| 旧控制台（删除处）| `MemoryPanel/web/src/starmap/StarmapLayout.tsx:635-642` | §3.3 |
| 回星图落点 | `MemoryPanel/web/src/layouts/GlobalHeader/index.tsx:83`（前插）| §3.3 |
| /legacy 默认落点 | `MemoryPanel/web/src/routes/index.tsx:59` | §3.2 |
| 首屏取数链 | `MemoryPanel/web/src/starmap/data/overview.ts:259-334` | §4.2 |
| 星图四路并发 | `MemoryPanel/web/src/starmap/StarmapProvider.tsx:204-212` | §4.2 |
| 车道上限 | `MemoryPanel/web/src/starmap/cache/apiCache.ts:33` | §4.4 |
| kit 禁令断言 | `MemoryPanel/web/src/starmap/kit/__tests__/discipline.test.ts:6,35-46,75` | §2.5 |
| 单壳断言 | `MemoryPanel/web/src/starmap/__tests__/layoutChrome.test.ts:73-77` | §3.6 §7.3 |
| 参考玻璃参数 | `D:/TDB/neural-creator-dashboard/src/neural/neural.css:21-26` | §2.3 |
| 参考画布压暗 | `D:/TDB/neural-creator-dashboard/src/neural/neural.css:66-67` | §2.2 |
| 参考右栏 IA | `D:/TDB/neural-creator-dashboard/src/neural/Analysis.jsx:203-233` | §5.1 |

---

文档结束。本设计不含任何代码改动；所有「必须改」的落点均给 文件:行，未实测项已在 §6.2 逐条标注【未验证】。
