# 灵魂记忆工作台 UI 设计（替代 MemoryPanel）

> 状态：设计稿 v1，待评审。所有接口、字段、权限、错误码均取自真实代码与 \`MemoryPanel/panel-api-doc.md\`，未落地的部分单独标「需新增」。
> 目标：用一张「一心四瓣」的记忆星图作为工作台入口，四层资产（记忆 / Wiki / CodeGraph / Skill）与灵魂核在同一个界面里既可视、又可管、又可查账。

---

## 1. 调研结论：现状是什么

### 1.1 一个前端，三种壳

| 壳 | 路由 | 组件 | 定位 |
|---|---|---|---|
| 神经元壳 | \`/\` | \`pages/NeuronPage.tsx\` → \`src/neuron/App.jsx\` | 当前默认入口；只读记忆四层，无写、无 wiki/codegraph/skill |
| 星图壳 | \`/starmap\` | \`StarmapProvider\` + \`StarmapLayout\` | 六星门抽屉；五体真 3D（Canvas 2D 手写投影） |
| 旧控制台 | \`/legacy\` | \`ConsoleLayout\` + 九页 | 功能最全，兜底用 |

\`routes/index.tsx:11-12\` 明确写着「星图从 / 退到 /starmap 是为了可回退」—— 即星图本来就是准备接班的那一套。

### 1.2 九页 \`/legacy\` 的能力分布

| PageId | 页 | 列表分页 | 写入 | 缺失 |
|---|---|---|---|---|
| \`chat_memory\` | ChatMemoryPanel + BlockDetail（56KB） | 详情内分层分页（L1/L2/L3 offset、L0 游标+时间范围） | 全 | — |
| \`wiki\` | WikiSourcesPanel | **无列表分页**（一次全量后前端过滤） | 建/ingest/sync/删/分配/上传 | — |
| \`code\` | CodeSourcesPanel | **无列表分页** | 注册/同步/删/分配/检索/探索 | 无结构图 Tab（仅星图用） |
| \`skills\` | SkillsPanel + SkillDetailPane | **无列表分页**（\`skill/list\` 内部循环翻页） | fork/导入/编辑/版本/附件 | — |
| \`soul\` | SoulPage 六段 | — | 人格草稿走旧控制台 | SVG 人物关系图 |
| \`team_*\` | TeamManagementPanel | — | 成员/智能体/密钥 | 改角色（后端无端点） |
| \`settings\` | SettingsPage 6 Tab | — | 应急闸/校准/常量真写 | — |

### 1.3 星图壳已做到的与没做到的

**已做**：五体（人格恒星 + 记忆/典籍/构筑/技艺四云）、确定性 hash 落点、按深度分桶批量绘制、统一缓存层（key/TTL/tag/泳道/单飞）、六个星门抽屉里 memory/soul/wiki/code/skills/team 全部可读可写（除设置）。

**没做**（源码自陈的缺口）：

| 编号 | 缺口 | 证据 |
|---|---|---|
| G1 | 设置站只读，任何修改仍走旧控制台 | \`SettingsStation.tsx:1-10, :196\` |
| G2 | 团队站未搬：智能体资产分配、人格草稿、导入历史对话、团队 CRUD | \`TeamStation.tsx:13-17\` |
| G3 | 通用「分配到指定 agent」弹窗（四型资产）未搬入星图 | \`AllocateAssetDialog.tsx:15-36\` 在 \`SM\` 零命中 |
| G4 | 技能导入（目录/对话）未搬 | \`ImportSkillDialog.tsx\` 无对应 |
| G5 | wiki/code 卡片视图未做 | \`KnowledgeStation.tsx\` 只列 Row |
| G6 | 记忆块 \`shared/private\` 筛选未暴露 | — |
| G7 | \`ingestWithPolling\` 10 分钟轮询未在真接口下验过 | \`knowledgeDeep.tsx:128\` |

**结论**：星图的**视觉与几何可以留**，但**页面层级与写操作必须重做**——它现在是「能看能点」，不是「能管」。

---

## 2. 真实接口的硬约束（设计必须遵守）

### 2.1 鉴权与信封

- 全部 \`POST /api/v1/*\`，唯 \`GET /health\`、\`GET /meta/instances\` 例外。
- Header：\`X-Tdai-Service-Id\`（实例 ID）+ \`X-Tdai-User-Key\`（\`auth/verify\` 除外）。
- 信封 \`{code, message, request_id, data}\`，**HTTP status = code**。
- 前端会话缓存在 \`localStorage['tdai-panel.session']\`（\`panelSession.ts\`）。

### 2.2 分页：三种范式并存，不能一概而论

| 范式 | 接口 | 要点 |
|---|---|---|
| limit + offset | \`chat-memory/layer\` 的 L1/L2、\`wiki/graph\`、\`code-graph/graph\`、\`chat-memory/archive/list\` | limit **clamp 到 100**（代码 \`LAYER_LIMIT_MAX=100\`；文档写的「(0,200] 回退 50」是错的） |
| 时间游标 | \`chat-memory/layer\` 的 L0 | \`before_ts\` → \`time_end = ts-1ms\`，游标模式 \`offset=0\` |
| 无分页 | \`chat-memory/team-assets\`、\`agent-fixed\`、\`mine\`、\`wiki/team-assets\`、\`code-graph/team-assets\`、\`wiki/page/ls\` | Panel 内部已拉全量 |
| 嵌套 pagination | \`skill/list\`、\`skill/versions\` | \`pagination:{limit 1..1000, offset}\` |
| page + page_size | \`chat-memory/recall-journal\` | 唯一一个，返回 \`has_more\` |
| 纯 limit 截断 | \`chat-memory/search\`、\`wiki/search\`、\`code-graph/search\` | 无 offset，**不能做「下一页」** |

> **对设计的影响**：用户要求的三处分页，只有记忆层是后端现成的。Wiki / CodeGraph / Skill 的**列表**没有后端分页 —— 只能二选一：
> - **(a) 前端分页**：一次全量（已经是现状），只是把 UI 切成页。零新增接口，但资产多了会慢。
> - **(b) 新增列表分页接口**：\`wiki/list\` 与 \`code-graph/list\` 都标了 \`@deprecated\`，正合适借机重做；skill 已有 \`pagination\`，直接透传即可。
>
> 建议：**Skill 走现成 pagination；Wiki/CodeGraph 走 (b)**，因为这两个 list 已经是 deprecated，改它们是顺路，不是加债。

### 2.3 时间范围：只有一个落点

\`chat-memory/layer\` 的 \`time_start\` / \`time_end\`（ISO8601），**仅 L0 / L1 生效，L2 / L3 静默忽略**。
- L0 比较 \`timestamp\` 毫秒；L1 比较 **\`occurred_at\`**（不是 \`created_at\`），空串在过滤激活时不命中。
- 超窗口抛 \`RANGE_TOO_LARGE\`（\`total>0 && returned===0 && offset<total\`），前端应渲染引导而不是弹错。

### 2.4 写入进度：已有落地，不必新增接口

- 回调 \`POST /knowledge/status-callback\`（S2S 无鉴权）写 \`ingest-progress-store\`（TTL 30min，相位单调合并）。
- \`wiki/get\` 在 \`status==='processing'\` 时把 \`progress\` 并进响应。
- **全仓无 SSE / WebSocket / EventSource**，写入动画只能轮询：wiki 2s、code-graph 8s、skill 不轮询（写操作后刷新）。

### 2.5 作用域与权限（最容易设计错的地方）

| 动作 | 语义 | 是否复制数据 | 权限 |
|---|---|---|---|
| \`chat-memory/allocate\` | 往绑定表 append \`(agent_id, asset_id)\` | 否，共享同一 asset | agent owner；asset 必须 \`visibility==='team'\` 或本人 owner；**不能把 agent 自己的记忆分配给自己**；重复 409；**非自有记忆 ≤ 2 条**（\`IMPORT_LIMIT_EXCEEDED\`） |
| \`chat-memory/set-agent-fixed\` | **全量替换** chat_memory 类绑定 | 否 | 同上；只替换 chat_memory 类，skill/wiki/code 绑定不受影响 |
| \`chat-memory/patch-scope\` | 改 \`visibility\`：team ↔ private | 否 | asset owner；切 private **不 prune** 他人绑定（脏绑定由读侧过滤） |
| \`knowledge/allocate\` | 绑定 wiki / codegraph | 否 | 非 owner agent 403 \`NOT_YOUR_AGENT\`；重复 409 \`ALREADY_ALLOCATED\` |
| \`knowledge/set-visibility\` | \`private|team|restricted|agent|task\` | 否 | owner-only（内核 \`assertCallerIsAssetOwner\`） |
| \`knowledge/grant\` | 写 ACL 行 | 否 | owner **且** \`granted_by===caller\`；前端目前**完全没有 UI** |
| \`skill\` fork | **真正复制**一份，新 \`owner_agent_id\` | **是** | \`agent-fixed-asset/*\` 被面板挡在 501，skill 只能 fork |
| \`chat-memory/unbind\` | 删绑定行 | 否 | agent owner；**不能解绑 agent 自己的 chat_memory**（\`CANNOT_UNBIND_SELF_CHAT_MEMORY\`） |
| \`knowledge/unbind\` | 删绑定行 | 否 | agent owner；**无 team_id 参数** |

**visibility 五值语义**（\`permission-checker.ts:66-114\`）：

| 值 | 谁能读 |
|---|---|
| \`private\` | 仅 \`owner_user_id\`，**admin 也拒** |
| \`team\` | 同 team 的 active 成员 |
| \`agent\` | 同 team，实际由绑定收敛 |
| \`restricted\` | 非 admin 必须 ACL 命中 user / team_role / agent |
| \`task\` | 非 admin 仅 read |

> **设计红线**：\`restricted/agent/task\` 三值**既无 UI 也无前端调用**，且 \`grant\` 无 UI。新 UI 若要做「提升到集团共享」，能安全表达的只有 \`team\` 与 \`private\`；\`restricted\` 要配 ACL 编辑器，成本高，建议**本期不做**，先留按钮禁用 + 说明。

---

## 3. 新 UI 设计

### 3.1 一句话

**一个壳，五个入口，三层导航。** 星图不再是「另一个页面」，而是这套 UI 的**首页背景 + 空间坐标系**；所有管理动作在右侧抽屉里完成，抽屉打开时星图不消失，而是被压暗并把相关节点连成线。

### 3.2 页面层级

\`\`\`
工作台（单壳，取代 / 与 /starmap）
├─ 顶栏：团队 ⇄ | Agent ⇄ | 作用域（团队池 / 我的） | 同步时间 | 刷新
├─ 主画布：一心四瓣星图（灵魂核居中，记忆/技艺/典籍/构筑四瓣）
└─ 右侧抽屉（五种，互斥）
   ├─ ① 灵魂  （人格恒星的详情）
   ├─ ② 记忆  （L0–L3）
   ├─ ③ 技艺  （Skill）
   ├─ ④ 典籍  （Wiki）
   └─ ⑤ 构筑  （CodeGraph）
\`\`\`

**为什么不是六星门**：现有六星门里 \`team\` 在星图上没有任何天体对应（团队不是记忆对象）。团队/成员/密钥属于**账号层**，应移到顶栏右下的「设置抽屉」，与五个记忆入口分开。

### 3.3 星图几何：一心四瓣

| 体 | 位置 | 颜色 | 说明 |
|---|---|---|---|
| 灵魂核 | 原点，永不动 | 白热，全局唯一高饱和 | 点击 → 灵魂抽屉 |
| 记忆瓣 | 内环（最近） | 冷青（沿用 L0–L3 四层色阶） | 与灵魂同库同服务 |
| 技艺瓣 | 中环 | 品红 | 同服务异域（\`/v3/skill/*\`） |
| 典籍瓣 | 外环 A | 青绿 | 跨服务，只有指针 |
| 构筑瓣 | 外环 B | 金橙 | 跨服务，只有指针 |

**必须保留的三条既有设计**（已在现星图验证过）：
1. 恒星钉在原点，拖拽只改观察角、绝不位移（m00730）。
2. 星点位置由 \`hash(asset_id)\` 决定 —— 同一条记忆永远落在同一处，刷新不变，这样「这里多了一个」才读得出来。
3. 只有真实对象才画星点，空层用旋臂气团给体量感，**不画假星**（m05624）。

**节点 = 真实对象**：

| 瓣 | 星点来源 | 上限 |
|---|---|---|
| 记忆 | L1/L2/L3/L0 真实条目 | L1 1600 / L2 400 / L3 60 / L0 1600，超限等比抽稀并在角标写「showing N of M」 |
| 技艺 | \`skill/list\` 的 head 版本 | 600 |
| 典籍 | 每个 ready 的 wiki 取 \`wiki/graph\` | 每库 320 节点 / 1400 边 |
| 构筑 | \`code-graph/graph\` | 420 节点 |

### 3.4 抽屉内部结构（五抽屉统一四段式）

\`\`\`
┌ 抽屉头：名称 · 作用域徽标 · 归属 · 动作按钮 ────────────┐
│ 段 1  清单     分页 / 筛选 / 搜索 / 状态徽标            │
│ 段 2  详情     页签（按层/按资产类型）                   │
│ 段 3  影响面   谁在用：已绑定 agent 列表 + 上限提示      │
│ 段 4  写入轨迹 进行中任务（进度轮询）+ 最近变更          │
└──────────────────────────────────────────────────┘
\`\`\`

**段 1 清单的分页策略**（对应本轮要求）：

| 抽屉 | 分页 | 实现 |
|---|---|---|
| 记忆 | L1/L2/L3 offset 分页；L0 时间游标「加载更早」+ 时间范围；顶部一个日期区间选择器（只对 L0/L1 生效，选 L2/L3 时禁用并提示） | 后端现成 |
| 技艺 | \`skill/list\` 的 \`pagination\` | 后端现成 |
| 典籍 | 列表分页 | **需新增**：重做已 \`@deprecated\` 的 \`wiki/list\`，加 \`limit/offset\` 并返回 \`total\` |
| 构筑 | 列表分页 | **需新增**：同上，重做 \`code-graph/list\` |
| 记忆块列表（team-assets） | 前端分页（现状即全量） | 不为它加接口 |

**段 2 详情的页签**（严格对齐真实字段，不造字段）：

| 抽屉 | 页签 | 数据来源 |
|---|---|---|
| 记忆 | L0 原文 / L1 原子 / L2 场景 / L3 核心 | \`chat-memory/layer\` |
| ｜ | 属性 | \`layer\` 返回的 33 字段（L1）：\`occurred_at / certainty / valence / arousal / significance / importance / sensitivity / version / session_key / scene_name / priority\` |
| ｜ | 证据 | \`source-messages\`（L1 → L0 原话，≤100 条/批）、\`evidence-by-ids\` |
| ｜ | 关系 | \`neighbors\`（\`maxHop≤3\`、\`maxN\` 截断）、\`path\`（\`maxHop≤3\`） |
| ｜ | 归档 | \`archive/list\`（limit+offset）、\`archive/restore\` |
| 技艺 | 正文 / 附件 / 版本 / 注入清单 | \`skill/get\`、\`files/read\`、\`versions\`、\`listing\` |
| 典籍 | 概览 / 图谱 / 页面 / 检索 / 原始素材 | \`wiki/get\`、\`wiki/graph\`、\`page/ls\`+\`page/read\`、\`search\`、\`raw/ls\`+\`raw/read\` |
| 构筑 | 仓库信息 / 结构图 / 检索 / 探索 | \`code-graph/get\`、\`graph\`、\`search\`、\`explore\`（后两者返回 \`{text,isError}\` 文本块，直接渲染 Markdown） |
| 灵魂 | 人格卡 / 特质 / 情绪 / 人物 / 感受 / 身份 / 注入 | \`soul-card\`、\`soul/trait-state\`、\`soul/emotions\`、\`soul/persons\`、\`mood\`、\`identity/read\`、\`soul/injection-stats\` |

**段 3 影响面**：每个资产显示
- 当前绑定到哪些 agent（\`agent-fixed\` 反查 / \`set-agent-fixed\` 的目标态）。
- 记忆借入**硬上限 2 条**，UI 在达到 2 时禁用「再分配」并显示原因，而不是等后端 400。
- 已转 private 的历史绑定：灰化 + 标 \`revoked\`（后端刻意返回全部物理绑定，前端负责标），并提供清理入口。

**段 4 写入轨迹**（这是「表现写入」的落点）：
- 进行中：\`wiki/get.progress\`（\`phase / total / completed / failed / skipped / percent\`）2s 轮询；code-graph 8s 轮询。
- 终态：\`ready\` / \`failed\` + \`sync_error\`。
- **星图侧同步**：新资产 ready 时，该节点从瓣心「长」出来（0.6s 缓动 + 一次亮度脉冲），并在抽屉段 4 留下一条记录。这是全局唯一的写入动画，避免满屏乱闪。

### 3.5 分配 / 提升 的统一交互

所有「分配」「提升」共用一个面板，只看三件事：**这个资产现在归谁、能去哪、去了之后谁能读**。

\`\`\`
[分配面板]
资产：记忆块 chat_memory-{team}-{agent}  当前作用域：团队
├ 分配到 Agent   （多选，已绑定的置灰；记忆显示 2/2 上限）
├ 提升到团队池   （visibility → team；记忆走 patch-scope，知识走 set-visibility）
└ 降为私有       （二次确认：已借入的 agent 将不可再读；不自动 prune）
\`\`\`

**四个必须写进 UI 文案的坑**：
1. 记忆「分配」是**借入**，不复制；agent 拿到的仍是 owner 的上下文，**不能写**。
2. 技能「分配」是**复制**（fork），副本独立可写 —— 与其它三层的语义不同，必须用不同动词（「派生副本」）。
3. 记忆借入 **≤2 条**，非自有记忆才算数，agent 自己的那块不占额度、也不能被解绑。
4. \`knowledge/unbind\` **不带 team_id**，而 \`chat-memory/unbind\` **带** —— 封装层要抹平。

### 3.6 需要新增的接口（最小集）

| # | 接口 | 为什么必须加 | 备注 |
|---|---|---|---|
| 1 | \`wiki/list\` 重做：\`{team_id, status?, keyword?, limit, offset}\` → \`{items, total}\` | 现为 \`@deprecated\` 且无分页；用户明确要求 Wiki 分页 | 不改则只能前端切片 |
| 2 | \`code-graph/list\` 重做：同上 | 同上 | 同上 |
| 3 | \`chat-memory/blocks\`（或给 team-assets 加 limit/offset） | 记忆块多时 team-assets 全量返回 | 可选，前端分页可先顶 |
| 4 | \`knowledge/list-grants\`（ACL 只读） | 做「提升到集团共享」时至少要能看现有授权 | 若本期不做 restricted 可延后 |

**不加的**：进度（已有 store + \`wiki/get\` 聚合）、分配（已有 allocate/set-agent-fixed）、提升（已有 patch-scope/set-visibility）、skill 分页（已有 pagination）。

### 3.7 技术选型建议

| 项 | 建议 | 理由 |
|---|---|---|
| 渲染 | 沿用现星图的 **Canvas 2D + 手写投影**，不引 three.js | 已在跑、体量小、深度分桶批量绘制性能可控；neuron 那份 WebGL 是另一套语言，不混用 |
| 框架 | 在 \`MemoryPanel/web\` 内新增 \`src/workbench/**\`，复用 \`lib/api/*\` 与 \`starmap/cache/*\` | 不重写 API 客户端；缓存层的 key/TTL/tag/泳道正好是这套需要的 |
| 路由 | 新路由 \`/workbench\`，先与 \`/\`、\`/starmap\` 并存，验证后再把 \`/\` 指过来 | 与现有「可回退」策略一致 |
| 状态 | 只用 \`StarmapProvider\` 那三个选择（team / agent / block）+ 各抽屉局部状态 | 避免再造全局 store |

---

## 4. 待确认（四个决策点）

1. **Wiki/CodeGraph 列表分页**：接受「新增/重做两个 list 接口」，还是本期只用前端切片？
2. **Skill 的「分配」动词**：确认用「派生副本」并明确告知是复制（会占存储、副本独立演进），还是隐藏这一层、统一叫「分配」但加脚注？
3. **restricted / agent / task 三档可见性 + grant（ACL）**：本期做不做？做的成本主要是一套 ACL 编辑 UI，后端接口已就绪。
4. **落地顺序**：先做「星图接真数据 + 五个抽屉只读」（可交付、可演示），还是直接一步到位连写操作一起上？

---

## 5. 落地拆解（按可交付切片）

| 切片 | 内容 | 交付物 |
|---|---|---|
| S1 | 星图几何重构为「一心四瓣」+ 真实资产落点（hash 定位）+ 左下改真实计数 | 可看的首页 |
| S2 | 五个抽屉的**只读**段 1+段 2（清单分页 + 详情页签） | 可用的浏览层 |
| S3 | 段 3 影响面 + 分配/提升面板（记忆、知识两层） | 可管的作用域层 |
| S4 | 段 4 写入轨迹 + 轮询 + 星图生长动画 | 可看写入 |
| S5 | Wiki/CodeGraph list 分页接口 + 接上 | 补齐分页 |
| S6 | 灵魂抽屉七面（目前星图已有，搬迁 + 对齐新壳） | 一心完整 |
