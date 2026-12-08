/**
 * 自维护人格层（Soul Persona）——数据模型、分层契约与缺省参数。
 *
 * 设计前提（见 docs/adr 与 2026-11-05 诊断）：
 * 1) 人格 ≠ 方法论。人格是「两件事打架时我站哪边」与「即使有用也不做」；
 *    方法论是「我怎么做事的」。二者必须分层承载、分层注入，不能混在一个槽里。
 * 2) 只增不减：任何淘汰都是 state 迁移（degraded → frozen），永不物理删除；
 *    合并是 mergedInto 指针，可拆回。因此自改可回退，才敢 0 人工。
 * 3) 全部写入走账本（soul_ledger），带 before/after 哈希、判定结果、evidence ids，
 *    这样任何一次自我改写都能被审计与回滚。
 */

/** 七层。method 层不是注入给人格段的方法论，而是「被拒为人格」的沉淀池（可审计、可不注入）。 */
export const SOUL_LAYERS = [
  "voice",
  "identity",
  "self",
  "values",
  "boundary",
  "relationship",
  "narrative",
  /* S7「关于你」：只放从他原话可直接核对的关于他的事实（称呼/职责/偏好/雷区/当前项目）。
   * 与 relationship 不同：那里是「我们之间发生了什么」，这里是「他是谁」。 */
  "human",
  "method",
] as const;
export type SoulLayer = (typeof SOUL_LAYERS)[number];

/** 会被注入 system prompt 的人格层（method 默认不注入）。 */
export const INJECTED_LAYERS: readonly SoulLayer[] = [
  "voice",
  "identity",
  "self",
  "values",
  "boundary",
  "relationship",
  "narrative",
  "human",
];

export type PersonaItemState = "active" | "degraded" | "frozen" | "merged";

/** 条目来源：用户原话 / 工具与环境事实 / L1 记录 / 事件层片段 / soul 自身产物 / 模型推断。 */
export type EvidenceOrigin = "user" | "tool" | "l1" | "episode" | "soul" | "model";

export interface PersonaItem {
  /** 稳定 id：layer + 内容规范化哈希；合并/更新时保持原 id。 */
  itemId: string;
  layer: SoulLayer;
  /** 条目正文（单条 ≤ maxItemChars[layer]）。 */
  text: string;
  state: PersonaItemState;
  /** 置信/权重 0..1；降级 ×degradeWeightFactor。 */
  weight: number;
  /** 支撑证据（L1 记录 id / episode id / 用户原文 id）。 */
  evidenceIds: string[];
  /** 证据覆盖的不同自然日（YYYY-MM-DD），用于独立性与陈旧判定。 */
  evidenceDays: string[];
  /** 证据来源分布（用于「证据独立性」门：soul 自身产出占比不得超过阈值）。 */
  evidenceOrigins: EvidenceOrigin[];
  createdAt: string;
  updatedAt: string;
  lastEvidenceAt: string;
  /** 被合并进哪一条（state=merged 时必填）。 */
  mergedInto?: string;
  /** 同义别名（合并进来的表述，可拆回）。 */
  aliases?: string[];
  /** 漂移分数历史（最近 N 次），用于连续低分判定。 */
  driftHistory?: number[];
  /** 矛盾计数（与自身或用户原话冲突次数）。 */
  contradictions?: number;
  /** 有效期末端（ISO）：冻结=此刻；结论合并取代=合并时刻。读侧据此判断条目是否还能进注入。 */
  validTo?: string;
  /** 有效期起点（ISO）：存量行没有这个字段时由 store 读回按 createdAt 回填，不改库。 */
  validFrom?: string;
  /** 实际过期时刻（ISO）：与 validTo 分开——validTo 是「判定失效的时刻」，expiredAt 是「真被回收的时刻」。 */
  expiredAt?: string;
  /**
   * 被哪一条取代（结论合并 P1-1 的生产者）。state 仍是 active，语义只由 validTo 承担：
   * 不引入第五个 state 是想让「合并取代」可被单一字段判定，且能原地 revive（删 validTo 即可）。
   */
  supersededBy?: string;
  /**
   * 取代判定码：consolidate:cap（同 (layer, object) 活跃行超过上限）／evidence:duplicate（同证据集、近乎逐字）
   * ／semantic:duplicate（同层语义同义，写侧 L6.9 去重）。三种都只写 validTo，state 不变。
   */
  supersededReason?: string;
  /** 结构化的层专属字段：boundary 的 scope/triggerExample、values 的 dilemma、voice 的 fewShot。 */
  meta?: Record<string, unknown>;
}

/* —— 事件层（soul_episodes，2026-11-05 用户拍板方案 A）——
 * 人格不能从「总结」里长出来：总结只剩结论，丢掉「当时谁说了什么、我放弃了什么」。
 * episode 是 L0 原始对话的确定性切片：逐字原话 + 对象 + 双方的立场 + 代价 + 情绪强度，
 * 由零 LLM 的词面标记挖出（episode.ts），LLM 只能「引用」它，不能发明它。 */
export const SOUL_EPISODE_KINDS = [
  "divergence",
  "correction",
  "decision",
  "value_conflict",
  "affect",
  // 2026-11-06：生产 L0 里真正带情绪的是这四类短句，此前被当成噪音或误判成纠正。
  "praise",
  "complaint",
  "pressure",
  "resignation",
  // 2026-11-07（P0-B）：最小任务通道。生产 L0 水位之后 37 行全是「跑下全量测试」这类派活，
  // 八类情绪/裁决标记一个都不命中 → episodes=0、特质 0 票、人格永不长大。
  // work 只给特质漂移与自我史供料，**不代表他有情绪**（emotionObjectForEpisode 对它返回空）。
  "work",
  // 2026-11-23（人格活起来 P1）：生活语域四类。
  // 此前九张标记表全是工作/冲突词：PRAISE 要「改得好/辛苦了」、COMPLAINT 要「你搞错」，
  // 「好耶」「笑死」「刚看到一只猫」「最爱白米饭」一个都不命中 → 判 work 或 null，
  // 情绪事件恒 0、心境恒平静、卡面「现在」块整块缺席。这四类只补通道，不改既有九类的判据。
  "mood_shift",
  "preference",
  "daily",
  "tease",
  // 2026-11-24（S13）：约定/要求语域。此前「说好了」「以后晚上十点以后就别催我干活」
  // 在九张冲突表与四张生活表上全部零命中，只落到 work 或 null——于是「我们之间说过什么」
  // 从不成为事件层证据，人格里长不出「答应过的事」这一层。这条只补通道，排在 daily 之后、
  // 派活之前，九类冲突判据一个字都没动。
  "agreement",
  // 2026-12-08（ADR-0054）：中性问句通道。语料级评测实证：四段日常对话只落 1 条 episode，
  // 「对账脚本你到底什么时候给我？」在十五张标记表上零命中 → 事件层里没有「他问过什么」，
  // 欠答（ADR-0053）在生产上只剩「恰好命中词表的问句」能触发。ask 只补这一条通道：
  // 无情绪（valence 0、不参与心境门）、零权重、不挂人格层（EPISODE_KIND_LAYERS.ask = []）。
  "ask",
] as const;
/* 读库时按这张表校验：新增 kind 忘了加进白名单会被静默改写成 decision，
 * 情绪评价随之被换成 0.8 的正向常态（2026-11-06 生产实证）。 */
export type SoulEpisodeKind = (typeof SOUL_EPISODE_KINDS)[number];

export interface SoulEpisodeQuote {
  /** 逐字原话（不截断语义的短句，≤160 字）。 */
  text: string;
  /** user | assistant */
  role: string;
  /** 原话所在的 L0 record_id（可回查）。 */
  recordId: string;
  at?: string;
}

export interface SoulEpisode {
  /** ep-<hash>：由 sessionId + 触发记录 id 决定，重跑幂等。 */
  episodeId: string;
  /** 发生时间（ISO）。 */
  at: string;
  /** YYYY-MM-DD：证据独立性按「不同自然日」计，不按条数。 */
  day: string;
  kind: SoulEpisodeKind;
  /** 一行事件标题（确定性生成，≤80 字）。 */
  title: string;
  /** 对象：这件事关于谁/什么（≤48 字）。检索与心境原因都用它。 */
  object: string;
  /** 参与方（user / assistant 的稳定称呼）。 */
  participants: string[];
  /**
   * 这条事件真实说话人的平台身份（L0 的 user_id / agent_id）+ 展示标签。
   *
   * 与 `participants` 的分工：participants 是展示层（「何晨」「assistant」，里面还有角色词），
   * 身份只认这里。缺省 = 老行/老库没带出真列（此时挂人只能按展示名回退）。
   * 不落盘：只有本次 tick 内解析 person_key 时用得到，落库的是 `persons`。
   */
  speaker?: { userId?: string; agentId?: string; displayName?: string };
  /**
   * P2-E：这条事件里在场的自然人（person_key 数组）。
   * 与 `participants` 分工明确：那边是展示名/角色名（「何晨」「assistant」），
   * 这边是 soul_person 的稳定键，按人过滤人格行要的是后者。
   * 空数组/缺列一律不设字段（undefined）——「解析不出人」与「没有参与方」不共用 []。
   */
  persons?: string[];
  /** 用户当时的立场/要求（逐字摘句）。 */
  userStance: string;
  /** 我当时的立场/做法（逐字摘句）。 */
  agentStance: string;
  /**
   * 同一句话的全文（截到 400 字），判据看它、展示看上面那句。
   * B10（2026-11-20）：修复措辞常在第 2 句之后（「有。三条都补上了」），首句列丢掉它会让
   * 「是否已修复」永远为假——承诺停在 open、关系四态记成「只回了话」。
   * 旧库/旧行缺列 = undefined，判据回落首句字段。
   */
  agentStanceFull?: string;
  /** 这件事里被放弃/付出的东西（没有就空串——不编造）。 */
  cost: string;
  /** 后续结果（下一条我的回复首句；没有就空串）。 */
  outcome: string;
  /** 同 outcome 的全文（截到 400 字）；判据优先读它，缺列回落 outcome。见 agentStanceFull。 */
  outcomeFull?: string;
  valence: number;
  arousal: number;
  /** 强度 0..1（由词面强度与标点决定，确定性）。 */
  intensity: number;
  /** 支撑该 episode 的 L0 record_id（触发消息 + 上下文）。 */
  evidenceIds: string[];
  sessionId: string;
  /** 原话（few-shot 的合法来源；voice 层只许引用这里出现过的句子）。 */
  quote: SoulEpisodeQuote | null;
  /** 情绪读数来源：lexicon=词面确定性打分；none=无情绪。 */
  affectSource: "lexicon" | "none";
  /** 事件里显式出现的价值取舍词（若有），审计用。 */
  signals?: string[];
  /**
   * P0-1：这条事件对哪些人格层有信息量（identity / values / boundary / relationship）。
   * 缺省 `undefined` = **未标注**（旧行，或读库回来时该列不存在）；
   * 「判定过但对人格层没有信息量」（如纯派活）同样不写空数组——两种状态由 undefined 一个值承载。
   * 当前不落盘：`soul_episodes` 还没有这一列，P0-2 接线时随 store 一起补。
   */
  layers?: SoulLayer[];
  /** 归档时刻：事件不再参与挖掘/注入，但保留可回溯（删除改为归档，S3）。 */
  archivedAt?: string;
  /**
   * 这条事件被积进心境的时刻（ISO）。缺省 = 还没积过。
   *
   * 为什么按事件打标而不是按时间水位：水位若取「处理时刻」，而事件的 `at` 是
   * 消息时间，那么凡是「上一 tick 之后才被挖出来的旧消息」都满足 at < 水位，
   * 会被永久跳过（生产实测：48 条事件里 11 条非 work，soul_emotions 却 0 行）。
   * 按事件 id 打标只回答「这条积过没有」，与两个时钟无关。
   */
  moodIntegratedAt?: string;
}

/**
 * P0-1：一条「对某层有信息量」的信号。
 *
 * 为什么要独立结构而不复用 `SoulEpisode.signals: string[]`：
 * 旧 signals 只记「命中了哪个词」，回答不了「这条词指向哪一层」；而人格落表要的正是后者。
 * 同一句里可以同时存在多条信号（纠正在前、认可在后），每条各自带层，互不遮蔽。
 */
export interface SoulEpisodeSignal {
  /** 命中的词面标记（原文字面片段，可回查；不含合成措辞）。 */
  signal: string;
  /** 由哪类标记命中：九类裁决/情绪 kind 之一（语气词按其最接近的一类记）。 */
  kind: SoulEpisodeKind;
  /** 这条信号指向的人格层。 */
  layer: SoulLayer;
}

/**
 * 情绪史一行：某条事件按某一版模板规则判出的情绪。
 *
 * 为什么要落表而不是只留 soul_state 一个快照：
 * 1) soul_state 只记「此刻」，下一次写入就把上一次覆盖掉，情绪史无法回放；
 * 2) 判据会改（标签扩容、路由调整），同一事件在不同版本下可能判成不同标签——
 *    所以主键含 templateVersion，旧行不被静默改写，审计能看出当时按哪版规则判的；
 * 3) 注入侧只说「因为 X 正在消退」，真正要回答「因为什么、对谁、多强、多久消退」
 *    必须有逐条记录可查。
 */
export interface SoulEmotionRecord {
  /** 来源事件 id（soul_episodes.episode_id）。 */
  episodeId: string;
  /** 事件发生时间（ISO）。强度衰减从这一刻起算。 */
  at: string;
  object: string;
  label: string;
  valence: number;
  arousal: number;
  /** 支配感 0..1；旧事件没有这一维时为 undefined（不伪造 0.5）。 */
  dominance?: number;
  /** 事件当时的原始强度（不衰减），读侧按标签半衰期重算。 */
  intensity: number;
  /**
   * 归因（§5 P3-A）：这条情绪的「因为谁」是 self / other / environment。
   * null = 判定时没有归因（不是「环境」）；旧行补列后同样是 null。
   */
  agency?: "self" | "other" | "environment" | null;
  /** 这条判定的把握度 0..1；null = 没算过（旧行），不是 0。 */
  confidence?: number | null;
  /**
   * 情绪对象挂在谁身上（§5 P3-A）：person_key，与 soul_person 的键同口径。
   * null = 对象不是某个人（如「召回的排序」），或判不出是谁。
   */
  objectPerson?: string | null;
  /** 评价向量（审计用：为什么判成这个标签）。 */
  appraisal?: unknown;
  /** P5：回指的底座事件 id（= soul_episodes.episode_id = soul_events.event_id）；null = 没接上。 */
  eventId?: string | null;
  /** P5：这条情绪牵动的目标（soul_goals.goal_id）；null = 与目标无关或没匹配上。 */
  goalId?: string | null;
  /** P5：评价五维 + 一致性门后的标记（audit 用；与 appraisal 同源，读面只需其一）。 */
  dimensions?: Record<string, number | string | boolean | undefined> | null;
  /** 判定所用版本（emotion-turn.ts 的 EMOTION_TEMPLATE_VERSION = llm-self-appraisal-v1）。 */
  templateVersion: string;
  /** 判定时刻（ISO）。 */
  appraisedAt: string;
  /**
   * 这一条读数是「本轮对话之前」还是「之后」（ADR-0031 D1）。
   * before = 开口前的起手情绪；after = 这条消息读完之后的情绪。
   * 旧行（规则链产出）没有这个区分，补列后为 null——不要当成 before。
   */
  phase?: "before" | "after" | null;
  /** 产生这条读数的那一轮（sha1(session\0message)[0:16]）；旧行为 null。 */
  turnId?: string | null;
  /** 支撑这条读数的原话（逐字引自本轮消息，G3 兜住）；旧行为 null。 */
  evidenceQuote?: string | null;
}

/**
 * 一轮自评的到账记录（soul_emotion_turns，ADR-0032 E9）。
 *
 * 为什么单独一张表：读数表只记「读到了什么」，读不到的那一轮在库里什么都不留，
 * 于是 trace 上「这一轮没读到」与「这一轮根本没发生」不可分辨，命中率也无从算起。
 * 这里每轮写一行——hit 指向读数，miss 带原因——缺席因此成为一等事实。
 */
export interface SoulEmotionTurnRecord {
  /** 这一轮的键：插件给的 turnId，缺省是 sha1(session\0message)[0:16]。 */
  turnId: string;
  /** 请求到达时刻（ISO）。 */
  at: string;
  sessionId?: string;
  /** hit = 本轮有读数；miss = 没有（原因见 miss）。 */
  status: "hit" | "miss";
  /** status=miss 时的原因码（llm-timeout / gate:G3 / no-message …）。 */
  miss?: string | null;
  /** 命中时这份读数的 traceId（= soul_emotions.episode_id 去掉 #phase）。 */
  traceId?: string | null;
}

export interface SoulEpisodeQuery {
  /** 关键词（标题/对象/双方立场/原话的 LIKE 检索）。 */
  text?: string;
  /** 精确对象过滤。 */
  object?: string;
  kind?: SoulEpisodeKind;
  /** 起始时间（ISO，含）。 */
  since?: string;
  limit?: number;
}

export interface SoulRejectionStat {
  code: string;
  count: number;
  /** 最近一次出现时间（ISO），便于判断是不是陈旧原因。 */
  lastAt?: string;
}

/**
 * 门拒计数（P0-2）：拒绝不再逐条进 soul_ledger，改按 (day, code, layer) 聚合。
 * 拒绝是「判据的统计量」而不是「人格的变更」——它不该占账本行，但必须仍可按 code 聚合。
 */
export interface SoulGateStatBump {
  /** UTC 日期 YYYY-MM-DD（tick 的 now.slice(0, 10)）。 */
  day: string;
  code: string;
  layer: string;
  /** 本批次该 (day, code, layer) 的增量。 */
  count: number;
  /** 最近一次发生时刻（ISO）。 */
  at: string;
}

export interface SoulGateStat {
  day: string;
  code: string;
  layer: string;
  count: number;
  /** 最近一次发生时刻（ISO）。 */
  lastAt?: string;
}

export interface SoulLedgerEntry {
  entryId: string;
  at: string;
  trigger: string;
  layer: SoulLayer | "all";
  itemId?: string;
  action:
    | "admit"
    /** @deprecated P0-2 起 worker 不再写 reject 行（改 soul_gate_stats）；仅用于读回历史账本。 */
    | "reject"
    | "update"
    | "merge"
    /** 同一句话的分类口径更新后换层（如「何晨是…」由 values 改判 relationship）；不是新增、不计变更率。 */
    | "reclassify"
    | "degrade"
    | "freeze"
    | "revive"
    /** 同对象更晚的一次未修复失败，证伪了「我补上了」这条修复主张（矛盾计数 +1，达阈值冻结）。 */
    | "contradict"
    | "rollback"
    | "drift"
    /**
     * 种子归一（a1r3-F5）：表单改了特质、本轮没有净票位移，轴值按新种子重算。
     * 与 drift 分开记——否则 updated_at 一刷新，读者分不清「刚漂过」和「只是种子重新归了一次」。
     */
    | "trait_normalized"
    | "budget_omit"
    /**
     * 结论合并（P1-1）：同 (layer, meta.object) 活跃行超过上限，超出者标失效（validTo 非空）。
     * 不是删除、也不是 freeze：state 不变，回滚/复活只需清 validTo。
     */
    | "invalidate"
    /** 情绪进入判断：本轮心境对候选/立场排序的实际影响（可回放）。 */
    | "arbitrate"
    /** 存量槽导入条目退出人格注入层（下沉为操作约束，不删除、可回滚）。 */
    | "retire"
    /** 整合周期标记：LLM 改写/漂移到期并实际跑过（节流锚点，无条目变更也记一条）。 */
    | "cadence"
    /** 运行告警（如语料语言未覆盖导致零生长）：进账本可查、可告警，不静默。 */
    | "alert";
  beforeHash?: string;
  afterHash?: string;
  /** 判定码集合（拒收原因 / 闸门结果）。 */
  gates: string[];
  reason: string;
  evidenceIds: string[];
  promptVersion?: string;
  /** 判定协议版本（TRAIT_PROTOCOL_VERSION 等），漂移/事件史账本据此刻源。 */
  protocolVersion?: string;
  model?: string;
  /** 回滚载荷：该条目变更前的完整快照。 */
  before?: PersonaItem | null;
}

export interface SoulBudgetReport {
  layer: SoulLayer;
  usedChars: number;
  budgetChars: number;
  rendered: number;
  omitted: Array<{
    itemId: string;
    text: string;
    chars: number;
    reason: "budget" | "frozen" | "merged" | "degraded_tail" | "max_items" | "superseded";
  }>;
}

export interface SoulMaintenanceConfig {
  /** 后台整合最小间隔（小时）。 */
  updateIntervalHours: number;
  /** 单轮最多改写条目数（防止一次翻修）。 */
  maxUpdatedPerCycle: number;
  /** 单次允许的最大文本差异比例（0..1）——即设计里的 α。 */
  alpha: number;
  /** 变更率窗口：windowDays 内同一层最多 windowRewrites 次改写。 */
  windowDays: number;
  windowRewrites: number;
  /** 无新证据 N 天后降级 / 冻结。 */
  degradeAfterDays: number;
  freezeAfterDays: number;
  degradeWeightFactor: number;
  /** 矛盾达到 N 次直接冻结。 */
  freezeContradictions: number;
  /** 合并的相似度阈值（embedding 或词面回退）。 */
  mergeSimilarity: number;
  /** 漂移阈值与「连续低于降级阈值的采样次数」（drift.ts 的 trailingBelow 按样本计数，不是自然日）。 */
  driftDegrade: number;
  driftFreeze: number;
  driftConsecutive: number;
  driftHistorySize: number;
  /** 证据独立性：来自 soul/model 的证据占比上限。 */
  /** 准入最小独立证据数（不同记录 id 计数；缺省 3，与 identity-discovery minEvidence 同款口径）。 */
  minEvidence: number;
  maxSoulEvidenceShare: number;
  /** 用户原话逐字支撑所需最小连续字数。 */
  verbatimMinChars: number;
  /** 红线单条最大字数（新入条目；存量导入放宽）。 */
  redlineMaxChars: number;
  /** 注入预算（字符）与条目上限，逐层。 */
  budget: Record<SoulLayer, number>;
  maxItems: Record<SoulLayer, number>;
  /** 单条最大字数。 */
  maxItemChars: Record<SoulLayer, number>;
  /**
   * @deprecated fallback-only：24 个 EmotionTemplate 全部自带 halfLifeHours（emotion.ts:174-229），
   * 消费点都是 `template.halfLifeHours || cfg.emotionHalfLifeHours`，本键实际永不命中。
   * 不要把它当生效旋钮；要调半衰期请改模板。
   */
  emotionHalfLifeHours: number;
  /** 心境半衰期（小时）。 */
  moodHalfLifeHours: number;
  /** 心境偏离基线的渲染阈值。 */
  moodDeviationThreshold: number;
  /** 事件层回看窗口（天）：只从这么久以内的 L0 原始对话挖 episode。 */
  episodeWindowDays: number;
  /** 单轮最多处理多少条 L0 消息（防止一次拉爆内存；按时间倒序截断）。 */
  maxEpisodeMessages: number;
  /** 单轮最多产出多少条 episode（按「纠正/分歧优先、最新优先」截断）。 */
  maxEpisodesPerRun: number;
  /** 进入 prompt 的 episode 条数上限（digest 行数；其余只留在库里可检索）。 */
  maxEpisodesForPrompt: number;
  /** voice few-shot 每条最多引用的原话数。 */
  voiceFewShotPerItem: number;
  /** identity/values 至少挂在几个真实 episode 上（narrative 只需 1 段来路）。 */
  minEpisodeEvidence: number;
  /** 关系层里指代对方的名字（用于要求关系判断点名具体的人，而不是泛泛的「他」）。 */
  personName: string;
}

const layerMaxItems = (n: number): Record<SoulLayer, number> => ({
  voice: n,
  identity: n,
  self: n,
  values: n,
  boundary: n,
  relationship: n,
  narrative: n,
  human: 12,
  method: 64,
});

const layerItemChars = (n: number): Record<SoulLayer, number> => ({
  voice: n,
  identity: n,
  self: n,
  values: n,
  boundary: n,
  relationship: n,
  narrative: n,
  human: n,
  method: n,
});

/**
 * S9（2026-11-07）：总闸 `soulMaintenance.enabled` 已删除——人格维护恒开，注入侧由插件
 * 按自身配置拉取；本对象只剩节拍/预算/阈值。
 */
export const DEFAULT_SOUL_MAINTENANCE_CONFIG: SoulMaintenanceConfig = {
  updateIntervalHours: 6,
  maxUpdatedPerCycle: 3,
  alpha: 0.15,
  windowDays: 7,
  windowRewrites: 1,
  degradeAfterDays: 30,
  freezeAfterDays: 90,
  degradeWeightFactor: 0.7,
  freezeContradictions: 2,
  mergeSimilarity: 0.85,
  driftDegrade: 0.75,
  driftFreeze: 0.6,
  driftConsecutive: 3,
  driftHistorySize: 7,
  minEvidence: 3,
  maxSoulEvidenceShare: 0.5,
  verbatimMinChars: 8,
  redlineMaxChars: 120,
  // 注入预算：与既有 soulRender 分段预算同量级但更紧（人格只放取舍，不放清单）。
  budget: {
    // 说话方式条目=一条概括 + 两组逐字原话（每条约 200 字）：300 字只剩 1 条，
    // 注入面看不到「同一要求换措辞反复重申」这种模式；600 字可渲染 2–3 条。
    voice: 600,
    identity: 400,
    // 自我模型：不是「我是谁」的重复，而是「我答应过自己什么、我不愿变成什么、
    // 哪次没守住、后来改成了什么」。300 字只能装下两条承诺 + 一句反悔，失败/复盘永远被挤掉；
    // 600 字能同时给出代价与去向（2026-11-06 生产注入实拍：失败 10 条、复盘 2 条全在预算外）。
    self: 600,
    values: 320,
    boundary: 2600,
    // 关系层实测 8 条 802 字（2026-11-05 生产导入：身份槽的用户事实按新口径并入关系层），
    // 500 字会把时区/环境/协作合同这类稳定事实静默挤出。
    relationship: 900,
    narrative: 300,
    // 关于你：称呼/职责/偏好/雷区/当前项目，≤12 行（HUMAN_MAX_LINES），每行短句。
    human: 600,
    method: 0,
  },
  // boundary 是「不变量集」：用户长期累积的红线实测 29 条，7 条会把历史红线挤掉。
  // 其余层仍是 7 条上限（人格要瘦，红线要全）。method 是审计池，64 条。
  // relationship 放宽到 12：关系事实随协作面增长（时区/环境/交付合同/家人），实测已 8 条。
  maxItems: { ...layerMaxItems(7), self: 8, boundary: 40, relationship: 12, human: 12, method: 64 },
  maxItemChars: layerItemChars(160),
  emotionHalfLifeHours: 3,
  moodHalfLifeHours: 48,
  moodDeviationThreshold: 0.15,
  // 事件层：30 天足够覆盖「最近一次为什么恼火」，又不会把半年前的旧立场当现在。
  episodeWindowDays: 30,
  // 30 天窗口在真实语料里远超 4000 条：hechen 生产库 14383 条 / 24 天，
  // 4000 条只剩最近一周，团队频道里的公开裁决根本进不来（2026-11-06 实测）。
  maxEpisodeMessages: 12000,
  maxEpisodesPerRun: 120,
  maxEpisodesForPrompt: 60,
  voiceFewShotPerItem: 2,
  // 一条身份/价值至少要能在两次不同的具体事件里成立，否则它只是「昨天一次情绪」。
  minEpisodeEvidence: 2,
  // 关系层要指名的人。默认给中性指向（「用户」），代码里不写死任何真实姓名：
  // 具体人名属于部署配置，写死会让所有租户的人格层都指向同一个人。
  // 关系层指名门（gates.ts）另有「他/她/你」代词通路，不依赖这个默认值。
  personName: "用户",
};

export function resolveSoulConfig(
  partial?: Partial<SoulMaintenanceConfig> | null,
): SoulMaintenanceConfig {
  if (!partial) return { ...DEFAULT_SOUL_MAINTENANCE_CONFIG };
  return {
    ...DEFAULT_SOUL_MAINTENANCE_CONFIG,
    ...partial,
    budget: { ...DEFAULT_SOUL_MAINTENANCE_CONFIG.budget, ...(partial.budget ?? {}) },
    maxItems: { ...DEFAULT_SOUL_MAINTENANCE_CONFIG.maxItems, ...(partial.maxItems ?? {}) },
    maxItemChars: { ...DEFAULT_SOUL_MAINTENANCE_CONFIG.maxItemChars, ...(partial.maxItemChars ?? {}) },
  };
}

export function isSoulLayer(v: unknown): v is SoulLayer {
  return typeof v === "string" && (SOUL_LAYERS as readonly string[]).includes(v);
}

export function isInjectedLayer(layer: SoulLayer): boolean {
  return INJECTED_LAYERS.includes(layer);
}
