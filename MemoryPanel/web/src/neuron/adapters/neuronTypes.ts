/**
 * adapters/neuronTypes.ts — 神经元前端（记忆域）数据契约。
 *
 * 与 docs/specs/2026-11-20-neuron-fork-plan.md §3 的 7 个导出形状逐一对应。
 * 背景：参考仓 neural-creator-dashboard 是「创作域」（作品/方法笔记/选题/草稿/概念），
 * 本仓换成「记忆域」（原子记忆/场景记忆/核心记忆/对话原文/人物），字段名保持
 * 创作域形状不变，避免改动 graph.js / pages.jsx / Analysis.jsx 的下游读取。
 *
 * 只定义类型，无运行时代码，故 .d.ts 与 .js 适配层可共用同一份事实源。
 */

/** 记忆空间快照（参考仓的账号快照）。 */
export interface NeuronSnapshot {
  /** 记忆空间名（取团队记忆块标题） */
  account?: string;
  /** 采集日期 YYYY-MM-DD */
  capturedAt?: string;
  /** 数据来源说明（必须写清是 TDB 还是示例） */
  source?: string;
  /** 已收录记忆的最早 / 最晚日期 YYYY-MM-DD */
  publishedFrom?: string;
  publishedTo?: string;
  /** 记忆块数量（team-assets 口径） */
  blocks?: number;
  /** 全部原子记忆的去重标签 */
  tags?: string[];
  [key: string]: unknown;
}

/**
 * 原子记忆卡片（参考仓的 post 作品）。
 * views / saves 是面板既有的两个指标位：分别承载「召回次数」「采纳次数」。
 */
export interface NeuronPost {
  id: string;
  title: string;
  /** YYYY-MM-DD；后端无时间时为 '' */
  date: string;
  /** 召回 Recalls（L1 metadata.recall_count，缺省 0） */
  views: number;
  /** 采纳 Adopted（L1 metadata.coreRefs 引用数，缺省 0） */
  saves: number;
  tags: string[];
  // 参考仓 Analysis.jsx 会读、但 TDB 侧没有真源的运营指标。
  // 一律允许 null = 「无数据」，由 UI 层落 '—'；不给 0，因为 0 会被读成「确实是 0 次」
  // 并进一步参与互动率等算术，编出假数字。
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
  follows?: number | null;
  impressions?: number | null;
  ctr?: number | null;
  duration?: number | null;
  importance?: number | null;
  significance?: number | null;
  [key: string]: unknown;
}

/**
 * 原子记忆正文（参考仓的 postContent）。
 *
 * 注意：plan §3 写的是 { [postId]: {body} }，但真实消费方是 neuron/works.js 的
 * `workContent.find(c => c.title === post.title)`，即**按 title 对齐的数组**。
 * 为不改下游，这里沿用 sample.js 的真实形状（数组）。
 */
export interface NeuronPostContent {
  title: string;
  body: string;
  tags: string[];
  media?: 'images' | 'video' | string;
  cover?: string;
  [key: string]: unknown;
}

/**
 * 场景记忆（参考仓的 note 方法笔记）。
 * path 必须以 '05-方法库 methods/' 开头：graph.js 取 path.split('/')[1] 作为二级目录节点，
 * 归属到 FOLDERS 里 id='f:methods' 的目录。首段只作结构前缀，不参与展示。
 */
export interface NeuronNote {
  id: string;
  title: string;
  path: string;
  body: string;
}

/** 核心池优先级三档（沿用参考仓三泳道）。 */
export type NeuronIdeaPriority = '高' | '中' | '低';
/** 核心池状态三档（沿用参考仓三泳道）。 */
export type NeuronIdeaStatus = '待写' | '已扩展' | '已转草稿';

/** 核心记忆（参考仓的 idea 选题）。id 必须是 number：drafts.source 用它做外键。 */
export interface NeuronSeedIdea {
  id: number;
  title: string;
  platform: string;
  priority: NeuronIdeaPriority;
  status: NeuronIdeaStatus;
  note: string;
}

/** 对话原文（参考仓的 draft 草稿）。 */
export interface NeuronSeedDraft {
  id: string;
  title: string;
  /** 关联的核心记忆 id；TDB 侧无该关系，恒 null */
  source: number | null;
  body: string;
}

/**
 * 人物（参考仓的 concept 概念）。
 * graph.js 里是 `for (const [name, terms] of CONCEPTS)`，所以必须保持 [名称, 命中词数组] 元组。
 */
export type NeuronConcept = [string, string[]];

/** 增量加载阶段，与 plan §3 的取数顺序一致。 */
export type NeuronLoadStage = 'L3' | 'L2' | 'L1' | 'L0' | 'persons' | 'team-assets';

/** 「已加载 N / 共 M」进度（plan §3 要求 UI 可见提示）。 */
export interface NeuronProgress {
  stage: NeuronLoadStage;
  /** 当前阶段已加载条数 */
  loaded: number;
  /** 当前阶段后端声明的总数（未知时为已加载条数） */
  total: number;
  /** true = 本次是示例数据回落 */
  sample?: boolean;
}

/** 7 个导出的完整集合（累积态）。 */
export interface NeuronData {
  snapshot: NeuronSnapshot;
  posts: NeuronPost[];
  postContent: NeuronPostContent[];
  notes: NeuronNote[];
  seedIdeas: NeuronSeedIdea[];
  seedDrafts: NeuronSeedDraft[];
  concepts: NeuronConcept[];
}

/**
 * onChunk 收到的一片数据：7 字段的子集，缺的字段给空数组 / 空对象。
 * 适配层实际发的是**累积快照**（每次都带全 7 字段），消费方可直接
 * `setState(s => ({...s, ...chunk}))` 覆盖，不会把先到的数据抹成空。
 */
export type NeuronChunk = Partial<NeuronData> & { progress?: NeuronProgress };

/** loadNeuronData 入参。 */
export interface LoadNeuronDataOptions {
  /** 团队轴（team-assets / persons 必需） */
  teamId?: string;
  /** agent 轴（persons 可选） */
  agentId?: string;
  /** 记忆块 id；缺失即判定后端不可用 → 回落示例数据 */
  blockId?: string;
  /** 每拿到一批就回调一次（至少 4 次） */
  onChunk?: (chunk: NeuronChunk) => void;
  /** 取消信号：已取消时提前返回，不抛错 */
  signal?: AbortSignal;
  /** 显式要求示例数据（调试用） */
  preferSample?: boolean;
}

/** loadNeuronData 返回值。 */
export interface LoadNeuronDataResult {
  /** true = 正常走完（含示例回落） */
  ok: boolean;
  /** true = 本次全部数据来自 sample.js */
  sample: boolean;
  /** true = 被 AbortSignal 提前取消 */
  aborted: boolean;
  /** 实际 onChunk 次数 */
  chunks: number;
}
