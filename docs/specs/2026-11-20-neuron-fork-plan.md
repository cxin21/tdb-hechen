# 2026-11-20 神经元前端 fork 迁移 · 任务拆分

> 状态：待执行（captain 拆分稿）
> 上游拍板：m01846 / m01859 / m01882 —— **原样复制参考仓源码，只换数据源与文案词汇；取代星云壳；全量铺开但懒加载；所有弹窗/页签/卡片完整迁移。**

## 0. 授权事实（必须进最终交付说明）

参考仓 `D:/TDB/neural-creator-dashboard` 的 LICENSE 第 1 行是 **PolyForm Noncommercial 1.0.0**，
NOTICE.md:7 声明 0.2.0（2026-10-06）起商用需单独授权。用户已知悉并明确选择「原样复制抄过来」。
本次迁移产物含该仓源码，**商用交付前须另行取得授权**。

## 1. 已完成（captain 亲手做，勿重复）

原样复制到 `MemoryPanel/web/src/neuron/`（字节级一致，仅 main.jsx 改名 App.jsx）：

| 目标文件 | 源文件 |
|---|---|
| `src/neuron/config.js` | `src/config.js` |
| `src/neuron/theme.js` | `src/neural/theme.js` |
| `src/neuron/graph.js` | `src/neural/graph.js` |
| `src/neuron/icons.jsx` | `src/neural/icons.jsx` |
| `src/neuron/neural.css` | `src/neural/neural.css` |
| `src/neuron/Home.jsx` | `src/neural/Home.jsx` |
| `src/neuron/NetworkCanvas.jsx` | `src/neural/NetworkCanvas.jsx` |
| `src/neuron/Analysis.jsx` | `src/neural/Analysis.jsx` |
| `src/neuron/pages.jsx` | `src/neural/pages.jsx` |
| `src/neuron/works.js` | `src/neural/works.js` |
| `src/neuron/App.jsx` | `src/neural/main.jsx`（改名） |
| `src/neuron/data/index.js` | `src/data/index.js` |
| `src/neuron/data/sample.js` | `src/data/sample.js` |

媒体：`MemoryPanel/web/public/neural/{avatar.svg, media/{orb.jpg,orb.mp4,jellyfish.jpg,jellyfish.mp4}}`（已就位，共 9.1MB）。

**已知必须修的搬迁副作用**：源文件位于 `src/config.js` / `src/data/` 时写的相对导入，搬进 `src/neuron/` 后错位。
凡 `from '../config'` → `'./config'`；`from '../data'` → `'./data'`。涉及 `graph.js`、`works.js`、`pages.jsx`、`App.jsx`
（各文件由下文对应任务的 owner 自行修，**不要交叉修改别人的文件**）。

## 2. 硬约束（所有任务共同遵守）

1. **样式不得重写**。`neural.css` 的数值、曲线、阴影、模糊参数一律照抄；只允许两类改动：(a) 隔离全局选择器，(b) 新增本仓需要的容器类。
2. **组件结构不得重排**。`Home.jsx` 的三舞台几何、`NetworkCanvas.jsx` 的绘制顺序、`Analysis.jsx` 的分区、`pages.jsx` 的三页骨架，保持原样。
3. **数据契约冻结**：`graph.js` 的节点/连线形状保持不变，下游组件靠它工作：
   - node: `{id, kind, label, deg, in, out, mutual, weight?, seed, x, y, d?, shared?, ...}`
   - link: `{a, b, kind, w, ab, ba}`，`kind ∈ KINDS/LINK_KINDS`
   - `graph.index` 为 Map，`graph.nodes` 数组，`graph.links` 数组
   任何字段改动必须同时改下游，且必须在回执里列出。
4. **文案改词但句式照旧**：把创作域的词汇换成记忆域（见 §4 词表），不要重写句式与英文副标题节奏。
5. **禁止新增依赖**。
6. **禁止碰** `MemoryPanel/src/**`（BFF）、`src/starmap/**`（旧星云壳，保留可回退）、`src/pages/**`（旧九页）。
   S5 例外：允许改 `src/routes/index.tsx` 与新增 `src/pages/NeuronPage.tsx`。
7. **TMP 门禁写法**（本仓硬坑）：必须是三条独立 export，写成 `export TMP=TEMP=TMPDIR=...` 只会赋值 TMP：
   `export TMP=D:/TDB/td-agemem/.scratch/tmp; export TEMP=$TMP; export TMPDIR=$TMP`

## 3. 数据契约：adapter 必须产出的形状（沿用 sample.js 的导出名）

`src/neuron/data/index.js` 由 `export * from './sample.js'` 改为**按环境切换**：
有后端（`window.__NEURON_DATA__` 或 loader 结果）用 TDB 映射，无后端回落 sample.js。导出名必须完全一致：

```js
snapshot   // {account, capturedAt, source, publishedFrom, publishedTo}
posts      // [{id, title, date:'YYYY-MM-DD', views, saves, tags:[], ...}]  ← 作品卡片要的指标
postContent// { [postId]: {body, ...} }
notes      // [{id, title, path, body}]                                     ← path 形如 '05-方法库 methods/...'
seedIdeas  // [{id:number, title, platform, priority:'高|中|低', status:'待写|已扩展|已转草稿', note}]
seedDrafts // [{id, title, source:number|null, body}]
concepts   // [{id, label?, ...}]  ← sample.js 里的原形状必须原样喂给 graph.js
```

**TDB → 创作域 映射表**（adapter 实现依据）：

| 参考实体 | TDB 实体 | 取数 |
|---|---|---|
| core 创作空间 | 人格核 / 记忆空间 | `GET /api/v1/chat-memory/soul-card` |
| 5 个 module（works/concepts/methods/ideas/drafts） | 记忆/人物/知识/代码/技能 | 沿用 `MemoryPanel/web/src/starmap/data/overview.ts` 的四云 + soul 口径 |
| post 作品 | L1 原子记忆 | `POST /api/v1/chat-memory/layer` `{layer:'L1', limit, offset}` |
| note 方法笔记 | L2 场景记忆 | `layer {layer:'L2'}`（无分页，返回目录成员） |
| idea 选题 | L3 核心记忆 | `layer {layer:'L3'}` |
| draft 草稿 | L0 对话原文 | `layer {layer:'L0', beforeTs}` 游标分页 |
| concept 概念 | 人物 | `GET /api/v1/soul/persons` |
| tag 话题 | 记忆块 / 标签 | `POST /api/v1/chat-memory/team-assets` |
| ghost 未创建 | 团队可见但未挂到本 agent | overview 的 lit/dark 口径 |
| resonance 双向共振 | `l1_links` mutual 边 | `POST /api/v1/chat-memory/neighbors`（maxN≤50、hop≤3） |

**客户端 API 入口已存在，直接 import，不要自己写 fetch**：
`MemoryPanel/web/src/lib/api/chat-memory.ts` 的 `chatMemoryApi`（`layer` 签名：`(blockId, 'L0'|'L1'|'L2'|'L3', limit=50, offset=0, path?, beforeTs?, timeStart?, timeEnd?)`）；
`lib/api/chat-memory-soul.ts`（soulCard / soulVersions / soulTraitState / injectionStats / emotions / persons）；
`lib/api/knowledge-api.ts`、`lib/api/skill-api.ts`；`lib/api/meta-instances.ts`。
**服务端 limit 上限 100**（BFF `clampLayerLimit` 默认 50 / 最大 100），一次要 1200 只会拿 50。

**懒加载契约（用户点名要求）**：adapter 导出
```js
export async function loadNeuronData({teamId, agentId, blockId, onChunk, signal})
```
按 L3 → L2 → L1 分页 → L0 游标 → persons → team-assets 的顺序，**每拿到一批就 `onChunk(partial)`**，
partial 形状 = §3 的 7 个导出（缺的给空数组），由 `App.jsx` 增量 setState。
禁止一次拉 11480 条再渲染；分页步长 ≤100，且必须有「已加载 N / 共 M」的可见提示。

## 4. 词表（创作域 → 记忆域，句式不变）

| 参考 | TDB |
|---|---|
| 创作空间 / Core | 记忆空间 / Core |
| 作品 / Work | 原子记忆 / Atomic |
| 方法笔记 / Method note | 场景记忆 / Scene |
| 选题 / Idea | 核心记忆 / Core memory |
| 草稿 / Draft | 对话原文 / Utterance |
| 概念 / Concept | 人物 / Person |
| 话题 / Topic | 标签 / Tag |
| 未创建 / Unresolved | 未点亮 / Unlit |
| 作品库 / Library | 记忆库 / Library |
| 创作台 / Drafts | 原文台 / Log |
| 选题池 / Ideas | 核心池 / Cores |
| 方法库 / Methods | 场景库 / Scenes |
| 概念网络 / Concepts | 人物网络 / Persons |
| 双向共振 / Resonance | 双向共振 / Resonance（保留） |
| 观看 / Views | 召回 / Recalls |
| 收藏 / Saves | 采纳 / Adopted |

## 5. 任务拆分（5 条并行，写域互不重叠）

### S1 · 数据适配层 `adapter`
- 写域：`MemoryPanel/web/src/neuron/data/**`、`MemoryPanel/web/src/neuron/adapters/**`（新建）
- 交付：`data/tdb.js`（TDB→创作域映射 + `loadNeuronData` 增量加载）、改 `data/index.js` 做切换、`adapters/neuronTypes.ts` 类型
- 判据：形状与 §3 逐字段一致；`loadNeuronData` 至少回调 4 次 chunk；单次 limit ≤100；无后端时回落 sample.js 且 `console.warn` 一次；`pnpm test` 不红

### S2 · 图谱语义层 `graph`
- 写域：`MemoryPanel/web/src/neuron/graph.js`、`MemoryPanel/web/src/neuron/works.js`
- 交付：修 `'../data'`→`'./data'`；KINDS/LINK_KINDS 文案按词表换；`buildGraph` 输入字段名按 §3 对齐（date→occurred_at 等适配在 adapter 内消化，graph 只认创作域形状）；保持 `buildGraph/forceLayout/stats/neighbors/latent/askGraph/moduleOf` 导出签名不变
- 判据：`graph.nodes`/`links` 形状与 §2.3 逐字段一致；`stats` 四数（content/links/mutual/ghosts）与 sample 数据自洽；无语法错误

### S3 · 主舞台 `stage`
- 写域：`MemoryPanel/web/src/neuron/Home.jsx`、`MemoryPanel/web/src/neuron/NetworkCanvas.jsx`
- 交付：三舞台几何与绘制时序**零改动**；只换文案与色值来源（沿用 `theme.js`）；确认 `reduced/paused/hover` 路径可用；`narrow<760` 分支保留
- 判据：hub/module/note 三态在 `graph.nodes.length = 0 / 5 / 800` 三档下都不崩；`NetworkCanvas` 的 DPR≤2、单 rAF、`prog()` 按 depth 分批 三条特性保留（在回执里逐条指出行号）

### S4 · 右栏与三页 `panels`
- 写域：`MemoryPanel/web/src/neuron/Analysis.jsx`、`MemoryPanel/web/src/neuron/pages.jsx`、新建 `src/neuron/pages/`（可选拆分）
- 交付：`Analysis.jsx` 的「分析概览 / Tiles / 全部指标 / 图谱分析 / Links 四组（双向⇄、出链→、反链←、二度⋯）」**结构完整保留**，只换词；`pages.jsx` 的 Library/Drafts/Ideas 三页 + `PageHead`/`MiniGraph` 完整保留；空数据要有空态句（照参考仓 `.empty-line` 样式）
- 判据：三页在 0 条数据下渲染出空态而非崩溃；Library 的搜索/排序、Drafts 的新建/删除/切换、Ideas 的三泳道 + 优先级 + 「图谱」跳转 全部保留

### S5 · 壳层与样式隔离 `shell`
- 写域：`MemoryPanel/web/src/neuron/App.jsx`、`MemoryPanel/web/src/neuron/neural.css`、`MemoryPanel/web/src/pages/NeuronPage.tsx`（新建）、`MemoryPanel/web/src/routes/index.tsx`
- 交付：
  1. `App.jsx` 去掉 `createRoot`/`import './neural.css'` 的入口职责（css 由 NeuronPage 引），改为 `export default function NeuronApp(props)`，props 接收 `{teamId, agentId, blockId}`；数据改由 `loadNeuronData` + `onChunk` 增量 setState；`window.confirm`（删草稿）换内置 `Modal` 二次确认
  2. `neural.css:15` 的 `html, body { margin:0; background:#0d0e0e }` **必须隔离**：改为 `.neural-root { background:#0d0e0e; }` 且不得出现裸 `html,body`；其余 389 条选择器一律不动
  3. `NeuronPage.tsx`：包一层 `<div className="neural-root">`，接 teamId/agentId/blockId（可复用 `useBackendStore`），引 `../neuron/neural.css`
  4. `routes/index.tsx`：`/` 挂 NeuronApp，原星云壳移到 `/starmap`（保留可回退）
- 判据：`curl` 检查 vite 转译产物不含裸 `html, body`；`/neuron` 与 `/` 均可渲染；切到 `/starmap` 旧壳仍可用；`pnpm build` exit 0

## 6. 统一验收（captain 亲做，子代理不自证）

1. `cd MemoryPanel/web && pnpm test`（当前基线 28 files / 272 tests，只许增不许减）
2. `pnpm build` exit 0
3. 浏览器黑盒：`node .scratch/panel-redesign-2026-11-20/final-acceptance.mjs <base> <out> <label>`
   + 识图目视（三态、缩放、数据量 1x/10x）
4. 诚实边界：真实内核未联调（MemoryCore 无 node_modules、本机零 .db），登录门靠 localStorage 注入 session 绕过，验收数据为合成（mock 8181）。

## 7. 回执格式（每个子代理必须按此回报）

```
任务：S<n> <name>
改动文件：<path:行号范围> …（逐条）
是否触碰写域外文件：否 / 是（列出）
判据自检：<逐条贴命令或读数>
已知风险与未做项：<逐条>
```
