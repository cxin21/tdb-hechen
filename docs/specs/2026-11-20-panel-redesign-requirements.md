# MemoryPanel 面板重设计 · 需求基线（唯一需求事实源）

- 日期：2026-11-20
- 作者：req-analyst（Team tdb-panel-redesign / t1）
- 状态：已收敛，可进入设计 → 实现
- 上游素材（只读，禁止修改）：.scratch/panel-redesign-2026-11-20/00-redesign-plan.md（219 行）、01-data-model.md（566 行）、02-api-inventory.md（614 行）、03-existing-ui.md（307 行）、04-reference-design.md（715 行）、05-p0-worklist.md（199 行）；docs/specs/2026-11-10-panel-starmap-redesign.md（174 行）、docs/specs/2026-11-11-starmap-ui-test-cases.md（71 行）
- 下游消费者：设计、实现（S1–S5）、验证、评审、集成

---

## 0. 事实源优先级与证据分级

### 0.1 冲突裁决顺序

1. 本文件（需求条目 R1–R39）——验收时只认本文件的判据。
2. 三项已拍板决议 D1 / D2 / D3（§2）——与本文件冲突时以决议为准，本文件须修订。
3. 既有规格 docs/specs/2026-11-10-panel-starmap-redesign.md（命名 / 空间 / 性能预算）与 docs/specs/2026-11-11-starmap-ui-test-cases.md（TC-A1..G6 既有验收用例）——本文件不推翻其中未被 R 条目覆盖的部分。
4. 四份调研报告与 00 / 05 方案稿——仅作证据与背景；其结论凡与本文件相左处，以本文件为准（§0.3 列出全部已修正处）。
5. .scratch/ 下任何文件与已拍板文档——**只读**，本任务与后续实现一律不得改写。

### 0.2 证据分级（本文件每条需求必须标注其一）

| 标注 | 含义 | 本轮是否亲验 |
| --- | --- | --- |
| 【实测】 | 本机亲跑命令 / 亲测运行期行为，有可复现输出 | 是（仅限 pnpm test、pnpm build、grep 计数） |
| 【静态代码】 | 逐文件实读源码，带 path:line 锚点 | 是（本文件所有锚点均已实读） |
| 【mock】 | 依据 mock 数据或前端内存缓存推演 | 部分（前端 TTL 矩阵） |
| 【未验证】 | 无运行环境 / 无浏览器 / 无服务，仅有推断 | 必须显式标注，不得写成结论 |

> 本轮**没有**可用后端服务与浏览器（无 dev server、无 NCC 环境），因此所有「点击后行为」「接口真实响应」类判断只能到【静态代码】层级；凡涉及真实响应体、真实延迟、真实观感的一律标【未验证】。

### 0.3 本轮对上游素材的修正（必须遵守）

| 编号 | 上游说法 | 实测 / 实读结论 | 后果 |
| --- | --- | --- | --- |
| C1 | 00-redesign-plan §3.2 用 .stage-star .network-canvas 写画布压暗 | .network-canvas 在 MemoryPanel/web/src **零命中**；真实画布 class 是 .fb-canvas（MemoryPanel/web/src/starmap/scene/FiveBodies.tsx:2022） | D3 判定式一律以 .fb-canvas 为准（§2.3） |
| C2 | 00-redesign-plan §3.2 的 .glass 类 | 全仓 .glass **零命中**，玻璃是净新增 | 玻璃必须由 S3 新建，不得假设已存在 |
| C3 | 03-existing-ui §5.2 N10 写 StarmapLayout.tsx:173-187 | 实际 window.confirm 只有 1 处：MemoryPanel/web/src/starmap/StarmapLayout.tsx:175 | N10 处置以单点为锚 |
| C4 | 03 报告称 N6 术语外泄含 L0–L3 | L0–L3 已由 LAYER_ZH 译为中文（MemoryPanel/web/src/starmap/StarmapLayout.tsx:57-64） | N6 真实残留只有 valence / block_id 类技术词 |
| C5 | 03 报告称 N5 空态层缺失 | kit 已有 Empty/Note/Skeleton（MemoryPanel/web/src/starmap/kit/index.ts:1-51），默认标题「这里还没有内容」由 render2.test.tsx:41-42 断言 | N5 只在新壳内为 resolved，旧九页 deferred |
| C6 | 03 报告称旧壳零回星图入口 | 实读确认：MemoryPanel/web/src/layouts/ConsoleLayout.tsx:40-83 只有历史 hash 兼容，无「回星图」导航 | N1 resolved 必须新建入口 |
| C7 | tokens.css 脏区颜色计数 | 亲测：全文件 hex 39 / rgba( 44；令牌块 :5-52 内 22 / 8；脏区 :521-668 内 **13 / 22**；中段 :53-520 内 4 / 14 | N13 量化证据，见 R9 / R10 |
| C8 | 换血可能波及既有测试 | galaxy.test.ts:74-79 **写死了三条画布边色** #4ec9d9 / #f08fa8 / #6fd39a（对应 tokens.css:385-387），这三色不在 --c-* 语义键内 | 换血**禁止**改 :385-387（R12） |

---

## 1. 现状问题清单 N1–N14（逐条处置）

处置态只有两种：**resolved**（本期由指定 R 条目闭环）、**deferred**（本期不做，给出理由与重新评估触发条件）。

| # | 问题 | 现状证据（path:line） | 处置 | 依据 R / 理由 |
| --- | --- | --- | --- | --- |
| N1 | 两个壳互不导航：/（星图）只有「旧控制台」按钮，/legacy（九页控制台）无任何回星图入口 | MemoryPanel/web/src/starmap/StarmapLayout.tsx:354-361（按钮，抽屉头 :635-642 还有一处）；MemoryPanel/web/src/layouts/ConsoleLayout.tsx:40-83（零入口）；路由 MemoryPanel/web/src/routes/index.tsx:32-73 | **resolved** | R1 / R3 / R4 —— D1 单壳的主症状 |
| N2 | 身份读取双轨：useAuthStore 与模块级 readAuth() 并存（readAuth 全仓 18 处） | MemoryPanel/web/src/components/LoginGate.tsx:47-54、MemoryPanel/web/src/stores/auth.ts:18,55 | **deferred** | 收敛需改认证层与 18 个调用点，属运行期风险改动，越出「面板视觉与信息架构」范围；本期只登记，**不得顺手改**。重新评估：认证层单独排期时 |
| N3 | 「挂到智能体」一词四义：引用 / 分配、Skill allocate、Fork 复制、导入新建 | MemoryPanel/web/src/**/SkillsPanel.tsx:11-16、ForkSkillDialog.tsx:84-121 | **resolved** | R26 —— 统一为「引用 / 复制 / 导入」三词，术语表进 R26 判据 |
| N4 | 三种列表 / 详情范式并存：整页替换、可拖分栏 + localStorage、星图抽屉 | MemoryPanel/web/src/starmap/StarmapLayout.tsx:625-653（抽屉）；旧页整页替换 | **deferred** | 合范式等于信息架构再设计，会与 D1 单壳改造互相打翻；本期只收敛**入口**（R1 / R3 / R4），不动范式。重新评估：单壳稳定后单独出交互规格 |
| N5 | 空态 / 错误态无共享层（各页各写） | kit 已有 Empty/Note/Skeleton：MemoryPanel/web/src/starmap/kit/index.ts:1-51、States.tsx:3；旧九页未接入 | **resolved（新壳）/ deferred（旧九页）** | R36 覆盖星图壳；旧九页逐个改属九页重写，deferred |
| N6 | 术语外泄：valence、block_id、asset_types、durative / observed / inferred | MemoryStation.tsx:249-250（「效价 {valence}」）、SoulStation.tsx:718（「强度 · 效价」）、MemoryGraphPanel.tsx:28（valence 类型） | **resolved** | R24 —— L0–L3 已中文（StarmapLayout.tsx:57-64），残留仅技术词 |
| N7 | 每屏信息密度过高：左 HUD 三卡一屏 30+ 数字 | MemoryPanel/web/src/starmap/StarmapLayout.tsx:369-482 | **resolved** | R25 —— 合并为一行四数字 + 溢出到抽屉 |
| N8 | 深路径不一致：/legacy/team/api-keys 三层 vs 星图站内 Section 两层 | MemoryPanel/web/src/routes/index.tsx:32-73 vs TeamStation.tsx:30 | **deferred** | 路由结构由 D1 明确「不改结构」（05-p0-worklist S4），本期只改默认落点（R2）；深路径统一需一次路由重构 |
| N9 | 重复展示：记忆 L0 条数在四处各算一次 | MemoryPanel/web/src/starmap/scene/FiveBodies.tsx:42-65（onLayers 回调）、:935-938 | **resolved** | R25 —— 计数单一来源由 R25 判据约束（onLayers 一处汇总） |
| N10 | 原生 window.confirm 混入 | MemoryPanel/web/src/starmap/StarmapLayout.tsx:175（全仓唯一 1 处；其余 18 处是 tea.confirm / Modal.confirm） | **resolved** | R28 —— 且本仓硬约束禁用 alert / confirm |
| N11 | CSS hack 承载交互：属性选择器关 tea 引导遮罩 | MemoryPanel/web/src/index.css:204-206（.tea-overlay[style*='z-index: 9999'] { display: none !important }）、:211-220 | **resolved** | R31 —— 改 tea 配置或移除引导，禁止属性选择器兜底 |
| N12 | sonner 装了但从未挂 Toaster | SettingsPage/index.tsx:16（注释自承「toast 不显示」）；ResourcePage/styles/page-style.css:46（[data-sonner-toaster] 死样式） | **resolved** | R29 —— 二选一：挂载或删除，不允许半装 |
| N13 | 视觉禁令机器检查盲区：discipline.test.ts 只扫 kit 目录 | MemoryPanel/web/src/starmap/kit/__tests__/discipline.test.ts:6（KIT_DIR 只指向 kit 目录）；tokens.css 不受检 | **resolved** | R8 / R9 / R10 / R18 —— 扫描范围扩到 tokens.css，并把 D3 判定式写成断言 |
| N14 | DESIGN.md 迁移清单行号全部漂移 | MemoryPanel/web/DESIGN.md:191-200（8 条清单的 tokens.css 行号与实测不符） | **resolved** | R39 —— 重写为「锚点 + 判据」而非行号；第 8 条（::selection / :focus-visible / tabular-nums）实际未做，由 R11 落地 |

统计：resolved 11 条（N1、N3、N5 新壳、N6、N7、N9、N10、N11、N12、N13、N14），deferred 3 条（N2、N4、N8）+ N5 旧九页部分。

---

## 2. 三项已拍板决议（最高约束）

### 2.1 D1 —— 合并成单壳

- 壳只有一个：/ 是星图壳（StarmapProvider + StarmapLayout），/legacy 是九页控制台，两者**双向可达**。
- 路由结构不改（MemoryPanel/web/src/routes/index.tsx:32-73 的子路由清单保持原样），允许的改动只有两处：/legacy 默认落点（R2）与新增双向入口（R3 / R4）。
- 现状：/legacy 的 index:true 落点是 <WikiPage />（MemoryPanel/web/src/routes/index.tsx:59），与「进控制台是要看记忆」的默认意图错位。

### 2.2 D2 —— 另起一套 token，不推翻现有体系

- 只改取值：MemoryPanel/web/src/starmap/theme/tokens.css:5-52（.starmap-root 令牌块）内的**变量取值**。
- 不改名、不新增语义键、不删键：变量名集合 diff 必须为空。
- 现有键必须全部保留：--bg / --bg2 / --ink / --dim / --dim2 / --line / --hair / --panel / --panel-solid / --field / --field-focus / --edge / --hud-w / --hud-w-r / --card-w / --c-fact / --c-lesson / --c-pref / --c-msg / --c-doc / --c-day / --c-l0..--c-l3 / --ok / --warn / --bad / --font；kit 语义层 --surface（:39）/ --surface-2（:40）/ --hairline / --star-dim（:43）/ --layer-l0..l3 / --focus（:48）/ --selection（:49）/ --ease-out（:50）/ --mono / --overlay（:52）。
- 后果：9 个引用 tokens.css 的文件零改动即可拿到新观感；回滚 = git checkout -- MemoryPanel/web/src/starmap/theme/tokens.css。

### 2.3 D3 —— 允许毛玻璃，但只在画布已变暗时（可机器校验）

**舞台状态定义**（本期新增）：.starmap-root 上同一时刻有且仅有一个舞台修饰类，取值 stage-hub / stage-cloud / stage-star。现状这三个类名在 MemoryPanel/web/src **零命中**，即舞台态无任何 class 表达，D3 的落地是净新增。

**允许 backdrop-filter 的判定式（形式化，可直接翻译成断言）：**

    allowed(css, rule, stage) :=
          stage == "star"
       AND selector(rule) 以 ".starmap-root.stage-star" 为前缀（选择器链锚定在 star 舞台）
       AND css 中存在画布压暗规则 canvasRule ∈ tokens.css 满足:
             selector(canvasRule)  == ".starmap-root.stage-star .fb-canvas"
             AND opacity(canvasRule)  <= 0.22
             AND blur(canvasRule)     <= 0.6px
       AND value(rule) 匹配 /^blur((1[0-9]|2[0-9])px)s+saturate((1|1.25))$/

    otherwise => 违规（构建即失败）

**由此派生的四条硬断言（R18 的实现合同）：**

| 断言 | 内容 | 落点 |
| --- | --- | --- |
| A1 | tokens.css 内任何声明 backdrop-filter 的规则，其选择器必须以 .starmap-root.stage-star 开头 | discipline.test.ts（扩围后扫 tokens.css） |
| A2 | tokens.css 必须存在 .starmap-root.stage-star .fb-canvas 规则，且 opacity 数值 <= 0.22、filter: blur(<=0.6px) | 同上 |
| A3 | 选择器含 .stage-hub 或 .stage-cloud 的规则块内，backdrop-filter 命中数为 0 | 同上 |
| A4 | kit.css 内 backdrop-filter 命中数为 0（**既有断言不放松**：discipline.test.ts:35-39） | 原断言保留 |

**枢纽态（hub）硬性要求：**文字标签与胶囊一律用不透明 background: var(--surface)，**禁止** rgba() 半透明，**禁止**叠玻璃。这与仓内既有明文一致：.station-veil .sheet 的注释逐字写着「实底，不用毛玻璃：面板后面还有星场，半透明会让星点在字上爬」（MemoryPanel/web/src/starmap/theme/tokens.css:191，样式值 :185-198）。另有两条既有禁令须在 D3 下协调而非删除：MemoryPanel/web/src/components/__tests__/loginGate.test.ts:32、starmap/kit/__tests__/discipline.test.ts:75。

> 判定式刻意不引用 .network-canvas（见 §0.3 C1），并刻意把「画布已变暗」从「同一规则」拆成跨规则 A1 + A2 两条 —— 单条正则无法安全表达「存在性 + 数值上限」。

---

## 3. 需求条目表（R1–R39）

列说明：**判据** = 可验收的客观断言；**锚点** = 本轮实读的 path:line；**证据** = §0.2 分级。

### A. 单壳与导航（D1）

| ID | 需求 | 验收判据 | 锚点 | 证据 |
| --- | --- | --- | --- | --- |
| R1 | / 与 /legacy 双向可达，任一为起点都能到另一壳 | 手点 8 条路径全部可达且不落 * → Navigate：/ → /legacy/wiki；/legacy → /；/legacy/code → /code；/legacy/skills → /skills；/legacy/memory → /memory；/legacy/soul → /soul；/legacy/team → /team；/legacy/settings → /settings | MemoryPanel/web/src/routes/index.tsx:32-73、StarmapLayout.tsx:354-361 | 【静态代码】（点击行为【未验证】） |
| R2 | /legacy 默认落点从 WikiPage 改为 ChatMemoryPage | routes/index.tsx 的 /legacy index:true 元素为 ChatMemoryPage；pnpm build 绿 | MemoryPanel/web/src/routes/index.tsx:59（现为 <WikiPage />） | 【静态代码】 |
| R3 | 「旧控制台」入口收敛为**唯一一处**（顶栏保留、抽屉头移除；或反之，由设计定，但不得并存） | 全仓 grep「旧控制台」文案命中数 = 1；pnpm test 绿 | StarmapLayout.tsx:354-361（顶栏）与 :635-642（抽屉头） | 【静态代码】 |
| R4 | ConsoleLayout 新增「回星图」入口（返回 /） | ConsoleLayout 渲染出可点击入口且 navigate('/')；入口在九个旧页均可见 | MemoryPanel/web/src/layouts/ConsoleLayout.tsx:40-83（现零入口） | 【静态代码】 |
| R5 | 作用域三键（团队 / 智能体 / 记忆块）在单壳顶栏可见、切换即时生效、写入单一 store | 切换后 useBackendStore.activeTeamId 与 localStorage['tdai-memory.activeTeam.v1'] 同步；无第二处写入口 | StarmapLayout.tsx:320-347、:77-82 | 【静态代码】 |

### B. token 体系换血（D2）

| ID | 需求 | 验收判据 | 锚点 | 证据 |
| --- | --- | --- | --- | --- |
| R6 | 只改 tokens.css 令牌块**取值**：不重命名、不新增语义键、不删键 | 变量名集合 diff 为空（改前 / 改后各提取一次变量名列表比对）；9 个引用文件零 diff；pnpm test 21 文件 / 215 用例全绿 | MemoryPanel/web/src/starmap/theme/tokens.css:5-52 | 【实测】基线 215 绿 / build 6.57s 通过 |
| R7 | 令牌块内配色改为中性五键 + 语义色降一档（取值表见 .scratch/panel-redesign-2026-11-20/05-p0-worklist.md 的 S1 节），保留全部键名 | 令牌块内每个声明的取值与 S1 表一致；--c-l0..l3、--layer-l0..l3 是别名，跟随指向不改名 | tokens.css:5-52（:39 --surface / :40 --surface-2 / :43 --star-dim / :48 --focus / :49 --selection / :50 --ease-out / :52 --overlay） | 【静态代码】+【实测】基线 |
| R8 | 视觉禁令扫描范围从 kit/ 扩到 tokens.css | discipline.test.ts 的目标文件清单包含 tokens.css 与 kit.css；旧断言（:30-77）对 kit.css 全部保留 | MemoryPanel/web/src/starmap/kit/__tests__/discipline.test.ts:6（KIT_DIR 仅指 kit） | 【静态代码】 |
| R9 | 脏区 tokens.css:521-668 内 16 进制色归零 | 段内 hex 命中数 13 → 0；颜色一律 var(--*) | tokens.css:521-668（现 13 hex：:531 #ffd479、:532 #ff8f8f、:585 #b9aee6、:594 #b8b2d6、:596 #f1ecff、:602-612 等） | 【实测】grep 计数 |
| R10 | 脏区 tokens.css:521-668 内 rgba( 归零 | 段内 rgba( 命中数 22 → 0；半透明底改 var(--overlay) / var(--panel) | tokens.css:521-668（:525-530 .fb-status 的 rgba(10,14,24,.68)、:559-572 .fb-sel、:602-612 .fb-sel-actions 等） | 【实测】grep 计数 |
| R11 | 补齐 DESIGN.md 第 8 条：::selection 用 var(--selection)、:focus-visible 扩到 button / [tabindex]、数字用 tabular-nums | ::selection 命中 >= 1（现 0）；button:focus-visible 与 [tabindex]:focus-visible 命中 >= 1（现仅 input / textarea / select 的 :focus） | tokens.css:104-110（仅输入类 :focus）；MemoryPanel/web/DESIGN.md:200（第 8 条） | 【静态代码】 |
| R12 | 换血**禁止**改三条画布图例边色 | tokens.css:385-387 保持 #4ec9d9 / #f08fa8 / #6fd39a；galaxy.test.ts 不改断言全绿 | tokens.css:385-387、MemoryPanel/web/src/starmap/**/galaxy.test.ts:74-79 | 【静态代码】 |

### C. 玻璃密度契约（D3）

| ID | 需求 | 验收判据 | 锚点 | 证据 |
| --- | --- | --- | --- | --- |
| R13 | .starmap-root 按舞台挂且仅挂一个 stage-hub / stage-cloud / stage-star | 运行期 document.querySelector('.starmap-root') 的 classList 中 stage-* 计数恒为 1；三态互斥由单一变量派生 | 现状零命中（MemoryPanel/web/src 内 grep stage-hub / stage-cloud / stage-star 全为 0） | 【静态代码】 |
| R14 | stage-star 下画布压暗：opacity <= .22、filter: blur(<= .6px)，过渡约 .9s | tokens.css 存在 .starmap-root.stage-star .fb-canvas 规则且满足数值上限（断言 A2） | 画布真实 class：MemoryPanel/web/src/starmap/scene/FiveBodies.tsx:2022（className="fb-canvas"） | 【静态代码】 |
| R15 | backdrop-filter **只**允许出现在 .starmap-root.stage-star 作用域内 | 断言 A1 绿：tokens.css 内 backdrop-filter 所属选择器全部以 .starmap-root.stage-star 开头 | 现状 backdrop-filter 仅在注释 / 断言中（components/login-gate.css:5、starmap/kit/kit.css:5、components/__tests__/loginGate.test.ts:32、discipline.test.ts:35-39 与 :75） | 【静态代码】 |
| R16 | hub / cloud 舞台玻璃零命中；枢纽态文字标签与胶囊用不透明 var(--surface) | 断言 A3 绿；hub 态截图目视无模糊（人工）；.stage-hub 块内无 rgba( | tokens.css:191（「实底，不用毛玻璃」既有明文）、:185-198；:39（--surface） | 【静态代码】+ 目视【未验证】 |
| R17 | kit.css 保持零 backdrop-filter，既有禁令断言不放松 | discipline.test.ts:35-39、:75 原样保留且绿 | MemoryPanel/web/src/starmap/kit/kit.css:5、discipline.test.ts:35-39 | 【静态代码】 |
| R18 | D3 判定式落成 4 条断言 A1–A4（§2.3） | 4 条断言全部存在且绿；先 RED（造一条违规规则须使其变红） | discipline.test.ts:6（扩围起点） | 【静态代码】 |

### D. 首屏性能（零后端改动）

| ID | 需求 | 验收判据 | 锚点 | 证据 |
| --- | --- | --- | --- | --- |
| R19 | L1 取数 limit 从 1200 收敛到 <= 100，并回读 applied_limit 显示「已截断」 | 传参 <= 100；UI 出现截断标注（「已展示 N/M」）；BFF 不再静默回落 50 | MemoryPanel/web/src/starmap/state/StarmapProvider.tsx:204-207（:205 传 1200）；MemoryPanel/src/panel/http/routes/chat-memory.ts:1095-1100（> 200 回落 50） | 【静态代码】（真实返回【未验证】） |
| R20 | L2 / L3 limit 统一 <= 100（现 140 / 80） | 三路传参均 <= 100 且语义一致；无 applied_limit 时至少不超内核上限 100 | StarmapProvider.tsx:206-207；内核上限 MemoryCore/src/gateway/generated/schemas.ts:41-44（max 100） | 【静态代码】 |
| R21 | 首屏串行请求数**不得增加**（本期不降，降依赖后端聚合 S6） | loadOverview 的 await guard(...) 计数 <= 现状 10 处；网络面板首屏请求数与基线一致 | MemoryPanel/web/src/starmap/data/overview.ts:259-330（:274 / :277 / :280 / :282 / :286-297 / :300 / :302 / :306 / :315 / :327） | 【静态代码】 |
| R22 | neighbors 冷并发受控：60 并发改为 <= 4 或按需触发 | 单次图视图并发 neighbors <= 4；不再对 slice(0,60) 一次性 Promise.all | MemoryPanel/web/src/starmap/**/MemoryGraphView.tsx:225-232（:225 slice(0,60)、:226-232 Promise.all） | 【静态代码】 |
| R23 | 连续切 agent 10 次不触发 429 | 手测 10 次无 429 响应；限速规则不变 | MemoryPanel/src/panel/http/middleware/rate-limit.ts:47-48（key 120/min、ip 60/min） | 【未验证】需运行环境 |

### E. 术语与信息密度

| ID | 需求 | 验收判据 | 锚点 | 证据 |
| --- | --- | --- | --- | --- |
| R24 | valence / block_id / asset_types 等技术词在 UI 文案层中文化 | 星图壳内 .tsx 的可见文案 grep valence / block_id / asset_types / durative / observed / inferred = 0（类型定义与测试除外） | MemoryStation.tsx:249-250、SoulStation.tsx:718、MemoryGraphPanel.tsx:28 | 【静态代码】 |
| R25 | 左 HUD 从「三卡 30+ 数字」降为「一行四数字 + 溢出进抽屉」；L0 条数单一来源 | HUD 可见数字项 <= 4；条数来自 onLayers 一处汇总，四处各算的调用点减少到 1 | StarmapLayout.tsx:369-482；FiveBodies.tsx:42-65、:935-938 | 【静态代码】 |
| R26 | 「挂到智能体」四义收敛为「引用 / 复制 / 导入」，并出术语表 | 术语表 3 词；SkillsPanel 与 ForkSkillDialog 的按钮文案只出现这三词 | SkillsPanel.tsx:11-16、ForkSkillDialog.tsx:84-121 | 【静态代码】 |
| R27 | 全大写 / 宽字距标签清零（脏区内 letter-spacing 6 处） | 脏区 letter-spacing 命中 <= 1（保留一处需给出理由）；text-transform: uppercase 命中 0 | tokens.css:544（.04em）、:552、:579（.06em）、:623（.10em）、:630（.08em）、:648（.02em） | 【实测】grep 计数 |

### F. 一致性与交互

| ID | 需求 | 验收判据 | 锚点 | 证据 |
| --- | --- | --- | --- | --- |
| R28 | window.confirm 全部改 Modal.confirm；仓内 alert / confirm 零新增 | window.confirm 命中 0；删除团队仍二次确认 | StarmapLayout.tsx:175（唯一 1 处） | 【静态代码】 |
| R29 | sonner 二选一：挂 <Toaster> 或删除依赖与死样式 | sonner 要么在根挂载，要么 package.json 无依赖且 page-style.css 无 [data-sonner-toaster] | SettingsPage/index.tsx:16（注释自承未挂载）、ResourcePage/styles/page-style.css:46 | 【静态代码】 |
| R30 | 顶栏三个原生 SelectBox + 团队 CRUD 三按钮换 kit ScopeBar | 顶栏无 SelectBox；使用 ScopeBar（kit/index.ts:44 已导出） | StarmapLayout.tsx:320-350；MemoryPanel/web/src/starmap/kit/index.ts:44 | 【静态代码】 |
| R31 | 引导遮罩的 CSS hack 移除，改 tea 配置或不再渲染引导 | index.css 内 .tea-overlay[style*=...] 命中 0 | MemoryPanel/web/src/index.css:204-206、:211-220 | 【静态代码】 |
| R32 | 键盘可达：星门 / 星点 / 按钮 Tab 焦点环可见，Esc 行为保持 | button:focus-visible / [tabindex]:focus-visible 有可见 outline；Esc 仍 nav('/') | tokens.css:104-110；StarmapLayout.tsx:94-100（全局 Esc） | 【静态代码】 |

### G. 诚实状态（不得把「未知」画成 0）

| ID | 需求 | 验收判据 | 锚点 | 证据 |
| --- | --- | --- | --- | --- |
| R33 | layer_counts 恒 0 不得渲染为「0」，改显「—/未知」或标 preview | 列表项无「0 条」式误导；未知态有可见区分 | MemoryPanel/src/panel/http/routes/chat-memory.ts:189-200（:195 layer_counts: emptyLayers()） | 【静态代码】 |
| R34 | 部分失败必须可见：状态条列出失败项，不得伪装空结果 | 单接口失败时其余云仍渲染 + 状态条列出失败项 | overview.ts 的 guard；tokens.css:546-551（.fb-focus）与 :525-530（.fb-status） | 【静态代码】 |
| R35 | 截断必须标注（与 R19 联动）：显示 applied_limit 或「已截断 N/M」 | 截断态有可见文案；无静默截断 | chat-memory.ts:1095-1100；StarmapProvider.tsx:204-207 | 【静态代码】 |
| R36 | 三处空态各有「入口 / 下一步」，且区分「窗口内无数据」与「库里无数据」 | 三个空态均带 action；文案可区分两种无数据 | MemoryPanel/web/src/starmap/kit/States.tsx:3、MemoryPanel/web/DESIGN.md:186 | 【静态代码】 |

### H. 门禁

| ID | 需求 | 验收判据 | 锚点 | 证据 |
| --- | --- | --- | --- | --- |
| R37 | MemoryPanel/web 的 pnpm test 进 CI | .github/workflows/ci.yml 存在 web test 任务；PR 上可见 | .github/workflows/ci.yml:9-63（仅 MemoryCore vitest）、:65+（仅 gates） | 【静态代码】 |
| R38 | 每步硬门：pnpm test 21 文件 / 215 用例全绿 + pnpm build 通过，且不得为过测试改断言语义 | 任何实现步提交前两命令均绿；git diff 中测试断言语义无削弱 | MemoryPanel/web/package.json:6-17（test / build 脚本） | 【实测】本轮亲跑 |
| R39 | DESIGN.md 迁移清单改写为「锚点 + 判据」，去掉会漂移的行号 | 清单条目均带 path:line 或可执行判据；无裸行号 | MemoryPanel/web/DESIGN.md:191-200（8 条，行号已漂移） | 【静态代码】 |

**计数：R1–R39 共 39 条，满足 <= 40。**

---

## 4. 明确不做项（本期红线，实现与评审均不得越界）

| 不做项 | 为什么不做 | 重新评估触发条件 |
| --- | --- | --- |
| **后端聚合端点 S6**：POST /api/v1/memory/counts、POST /api/v1/memory/overview（替首屏 9–13 次）、POST /api/v1/soul/person/search | 本任务 outOfScope 含 MemoryPanel/src/；三项内核端点已存在但 BFF 未暴露（MemoryPanel/src/panel/http/app.ts 内 grep /count 与 counts 均 0 命中），改后端需另一套门禁（MemoryCore typecheck-gate + vitest + BFF 单测）。本期把「首屏 <= 6 请求」目标顺延（R21 只保证不增加） | 前端收敛（S5）落地且稳定后，作为独立后端任务排期 |
| **节点坐标持久化**（「记住拖到的位置」） | graph.ts 无坐标字段、无持久层，属数据模型新需求而非新皮肤（01-data-model §7.3 列 P2） | 交互层确认要「可编辑星图」时 |
| **SoulPage 重构**（1,891 行） | 人格七端点与人格卡已可用，重构属独立信息架构工程；本期只让 token 换血与 D3 条件化影响其外观 | 人格页出现独立交互需求时 |
| 全局节点 id 命名空间 + person 与记忆的正规边 | 需内核与 BFF 双侧数据模型改动（01-data-model §7.4 列 P0，但不在面板侧） | 与 S6 合并排期 |
| 真实 l1_links 边替代前端合成边 | 现星图一条真实边都没读，边全部由 session(1.0) / person(0.8) / day(0.6) 合成；接真实边需处理 derived_from 占 78% 的默认隐藏策略与六种关系语义，属交互设计 | 出关系交互规格后 |
| L3 结构化拆节点、L2 成员列表 | 01-data-model §7.4 列 P1 / P2；L3 是单 Markdown 文件不可拆 | 数据侧提供成员列后 |
| tokens.css:53-520 中段 14 处 rgba( 清零 | 与脏区解耦，避免一次性大 diff；中段已基本 token 化，剩余为滚动条 / 卡片底 | S2 完成后按文件节流小步清理 |
| N2 身份双轨收敛 / N4 三种范式合并 / N8 深路径统一 | 见 §1 各条理由（认证层、信息架构、路由重构，均越界或风险过高） | 见 §1「重新评估」列 |
| 浅色主题 / 自绘图标库 / 改数据口径与接口 | 既有明文非目标：MemoryPanel/web/DESIGN.md:202-204 | 不作为本期讨论项 |
| 修改 .scratch/ 下任何报告、00 / 05 方案稿、本文件之外已拍板文档 | 治理硬约束（任务书明令） | 永不（除用户显式授权） |

---

## 5. 验收总口径

### 5.1 命令门（每步必跑，串行）

    # 0) Windows Temp ACL 坑：先设临时目录，否则 tsc / vitest 可能报 ACL
    export TMP=D:/TDB/td-agemem/.scratch/tmp TEMP=D:/TDB/td-agemem/.scratch/tmp TMPDIR=D:/TDB/td-agemem/.scratch/tmp
    cd MemoryPanel/web
    pnpm test      # 判据：21 files / 215 tests 全绿（R38）
    pnpm build     # 判据：tsc && vite build 通过（R38）

基线（本轮实测，2026-11-20）：pnpm test 21 文件 / 215 用例全绿，Duration 约 2.78s；pnpm build 通过，built in 6.57s，产物 dist/assets/main-Dhys53V9.js 2,367.17 kB（gzip 607.70 kB）、main-BBcwXMv-.css 611.66 kB（gzip 101.30 kB），存在 chunk > 500 kB 警告（**已知，不属本期缺陷**）。

### 5.2 人工目视门（三张截图，缺一不算过）

| 截图 | 场景 | 判据 |
| --- | --- | --- |
| G1 | hub 态（人格恒星聚焦） | 无任何模糊 / 玻璃；胶囊与标签实心；画布未被压暗 |
| G2 | star 态（画布压暗） | 画布可见压暗与轻微模糊；右栏 / 面板可见玻璃；文字不被星点穿透 |
| G3 | 换血前 vs 换血后（同一视角） | 令牌块取值变化生效，且无第三套新色混入 |

> 三张截图为【未验证】项，须由实现方在真实运行环境产出；静态代码无法替代。

### 5.3 既有验收用例的继承

docs/specs/2026-11-11-starmap-ui-test-cases.md 的 TC-A1..A3 / TC-B1..B5 / TC-C1..C5 / TC-D1..D5 / TC-E1..E6 / TC-F1..F4 / TC-G1..G6（共 41 条）中，未被本文件 R 条目覆盖的部分继续有效，实现方不得使其退化。**本轮未复跑这 41 条用例**（无服务、无浏览器）——引用状态为【未验证】。

---

## 6. 未验证清单（必须随实现进度逐条消解）

| # | 未验证内容 | 为什么未验证 | 消解方式 |
| --- | --- | --- | --- |
| U1 | 参考物 D:/TDB/neural-creator-dashboard 的实际观感（04 报告未在浏览器实跑，只有截图 + 源码） | 本轮无浏览器 | 实现方对照 .scratch/panel-redesign-2026-11-20/ref-hub.png、ref-module.png、ref-item.png |
| U2 | S1 换血后的观感是否「像参考物」 | 需真实渲染 | 三张截图（§5.2 G3） |
| U3 | BFF limit = 200 打内核 max 100 的真实行为（是回落还是 400） | 无服务 | 起 BFF 后打一次，记录响应 |
| U4 | /v3/atomic/query 排序口径 | 无内核 | 同 U3 |
| U5 | layer(limit=1200) 真实返回体（份额与延迟） | 无服务 | 同 U3 |
| U6 | 真实并发崩溃点（429 / 504 的触发阈值） | 无服务 | 压测脚本（不在本期） |
| U7 | .stage-* 舞台状态切换的实际触发时机（点恒星 / 进站 / 出站） | 属设计未定 | 设计阶段产出状态机后回填 R13 |
| U8 | 参考物许可边界（PolyForm-Noncommercial-1.0.0）下的具体可用元素清单 | 法务判断 | 仅复用颜色 / 圆角 / 模糊 / 字距 / 曲线 / 版式比例这些风格元素，**不复制源码、文案、图片**（04 报告 §0） |

---

## 7. 附录 A：强制锚点索引（每条至少被引用一次）

| 强制锚点 | 被引用处 | 该锚点是什么 |
| --- | --- | --- |
| MemoryPanel/web/src/starmap/theme/tokens.css:5-52 | §2.2、R6、R7 | .starmap-root 令牌块（D2 唯一允许改动的取值区） |
| MemoryPanel/web/src/starmap/theme/tokens.css:521-668 | §1 N13、R9、R10 | 「五体星图（P0）」脏区（hex 13 / rgba 22） |
| MemoryPanel/web/src/routes/index.tsx:32-73 | §2.1、R1、R2、§1 N8 | 路由唯一事实源（/ 与 /legacy 并列） |
| MemoryPanel/web/src/starmap/StarmapLayout.tsx:313-366 | R1、R3、R5、R30 | 顶栏（含「旧控制台」入口 :354-361） |
| MemoryPanel/web/src/starmap/state/StarmapProvider.tsx:204-207 | R19、R20、R35 | 三路 layer 取数的 limit 传参点（1200 / 140 / 80） |
| MemoryPanel/web/src/starmap/kit/__tests__/discipline.test.ts:6 | §1 N13、R8、R18 | KIT_DIR 定义处（扫描范围扩围的起点） |

## 8. 附录 B：其他关键锚点速查

- 画布真实 class：MemoryPanel/web/src/starmap/scene/FiveBodies.tsx:2022（.fb-canvas）
- 面板「实底不用毛玻璃」既有明文：MemoryPanel/web/src/starmap/theme/tokens.css:191（样式值 :185-198）
- BFF layer limit 夹取：MemoryPanel/src/panel/http/routes/chat-memory.ts:1095-1100
- 内核分页上限 100：MemoryCore/src/gateway/generated/schemas.ts:41-44
- 限速规则：MemoryPanel/src/panel/http/middleware/rate-limit.ts:47-48
- 首屏串行取数：MemoryPanel/web/src/starmap/data/overview.ts:259-330
- 前端 TTL 矩阵：MemoryPanel/web/src/starmap/cache/apiCache.ts:21-31
- 既有测试写死的边色：MemoryPanel/web/src/starmap/**/galaxy.test.ts:74-79
- 引导 hack：MemoryPanel/web/src/index.css:204-206、:211-220
- kit 导出清单（含 ScopeBar :44）：MemoryPanel/web/src/starmap/kit/index.ts:1-51
- DESIGN.md 非目标：MemoryPanel/web/DESIGN.md:202-204
- 既有规格：docs/specs/2026-11-10-panel-starmap-redesign.md（命名 / 空间 / 性能预算）、docs/specs/2026-11-11-starmap-ui-test-cases.md（TC-A1..G6）

---

## 9. 签署

- 需求条目 39 条、现状问题 14 条、不做项 10 项、未验证项 8 条均已列明。
- 本文件为后续实现与评审的**唯一需求事实源**；任何偏离必须回到本文件修订，不得在实现中静默扩权。
