/**
 * Plugin configuration types and parser (v3).
 *
 * Config is organized into flat functional groups:
 *   capture, extraction, persona, pipeline, recall, embedding
 *
 * Minimal config (zero config): {} — all fields have sensible defaults.
 */
import { clampMaxFacts, DEFAULT_MAX_FACTS } from "./core/record/fact-key.js";
import type { WriteFactRowsConfig } from "./core/record/write-policy.js";
import {
  normalizeRerankFilterKeepRatio,
  normalizeRerankFilterMarginTop,
  normalizeRerankFilterRule,
} from "./core/recall/rerank/filter-ruler.js";
import { DEFAULT_RERANK_CANDIDATES, defaultRerankMinScore } from "./core/recall/rerank/defaults.js";
import { parseUnknownPrincipalPolicy } from "./gateway/auth-binding.js";
import { normalizeTeamOwnershipWhitelist, parseTeamOwnershipMode } from "./gateway/team-ownership.js";
import { injectWrapperModeOf, type InjectWrapperMode } from "./core/recall/inject-wrapper.js";
import {
  DEFAULT_SOUL_MAINTENANCE_CONFIG,
  resolveSoulConfig,
  SOUL_LAYERS,
  type SoulLayer,
  type SoulMaintenanceConfig,
} from "./core/soul/types.js";
import { DEFAULT_IGNORE_SESSION_PATTERNS } from "./utils/session-ignore.js";

// ============================
// Type definitions
// ============================

/** Prompt family for L1-L3 memory pipeline. */
export type MemoryPromptMode = "chat" | "code";

/** Capture settings — controls L0 conversation recording. */
export interface CaptureConfig {
  // `enabled` 已于 2026-11-07 删除：全仓库零读取点（grep `capture.enabled` = 0）。
  // 采集是写侧主链路，当前没有关掉它的路径——要停采集只能不挂插件；
  // 若将来要开关，先接 auto-capture.ts 的入口再恢复键，别只把字段加回来。
  /** Glob patterns to exclude agents (e.g. "bench-judge-*"); matched agents are fully ignored */
  excludeAgents: string[];
  /**
   * L0/L1 local file retention days used as TTL switch.
   * 0 means cleanup disabled.(default: 0)
   */
  l0l1RetentionDays: number;

  /**
   * Allow dangerous low retention (1 or 2 days).
   * Default false: when disabled, non-zero retention must be >= 3.
   */
  allowAggressiveCleanup: boolean;
}

/** Extraction settings (L1) — controls memory extraction from conversations. */
export interface ExtractionConfig {
  /** Enable background extraction (default: true) */
  enabled: boolean;
  /** Enable L1 smart dedup (default: true) */
  enableDedup: boolean;
  /** Max memories per session (default: 20) */
  maxMemoriesPerSession: number;
  /**
   * task-81（接线 task-62 的会话隔离守卫）：L1 抽取语料的会话范围。
   *
   *  - "session"（缺省，2026-10-31 起）：一批里出现 >1 个 session_id 时只抽取
   *    **最靠前的那一个会话**，其余整组延后到下一轮；游标只推进到「被延后行的
   *    最早 recorded_at_ms − 1」。代价=被选中会话里晚于该水位的行会被重取一次
   *    （dedup 兜底、不产生重复记忆），换「抽取语料不跨会话」。
   *  - "profile"：旧行为（多会话同批），仅供排查/灰度，不建议长开。
   *
   * 语义依据（用户口径）：检索可以跨会话，抽取不能混。
   */
  sessionScope: "session" | "profile";
  /** GROW-EVO P2（§2.2）：durative 效期提取开关（缺省 false = 提取侧不写 valid_start） */
  durativeEnabled: boolean;
  /** D-4（2026-09-22 拍板）：周期性事实提取块（RECURRENCE_BLOCK 门；缺省 false = 逐位现状）。
   *  落点=既有 memory.extraction 组（ExtractionConfig）——勿另开子树（混合行尾教训再现）。 */
  recurrenceEnabled: boolean;
  /**
   * #137（W1 双通道）：多事实抽取块（FACTS_BLOCK 门；缺省 false = prompt 字节逐位不变）。
   * 开启后每条 memory 多输出 facts（2-5 条自足短语，可选 subject/predicate/value），
   * parse 侧归一化后落 metadata.facts / metadata.factTriples——写侧事实通道据此建键。
   * 这是「单短语 metadata.subject 事实覆盖太弱」的治本点（#137 票面根因①）。
   */
  facts: {
    enabled: boolean;
    /** 每条记忆最多保留几条事实（缺省 5；clamp 1..12）。 */
    maxFacts: number;
    /** 是否要求/接受三元组形状（缺省 false——只要短语可减少 LLM 输出体积与幻觉面）。 */
    includeTriples: boolean;
  };
  /**
   * A3（P1）原子性字符上限（config-first，2026-11-02）：一条记忆只记一个可验证断言，
   * 合并后超过该字符数必须拆分。缺省 300 = 逐位现状（prompt 文本不变）；生产按离线复放
   * 校准后上调（600）。clamp 120..2000。
   */
  atomicMaxChars: number;
  /**
   * A3（P1）原子性措辞重写（config-first，缺省 false = prompt 字节逐位不变）：
   * 开启后「一条记忆只记一件事」→「一条记忆只记一个可验证断言（主语+谓词+值/时间）」。
   */
  atomicityRewrite: boolean;
  /**
   * A3（P2）写侧主语标注（config-first，缺省 false = 逐位现状）：命中 agent 自述形态的
   * 记忆在 metadata.actor 写 "agent"；读侧按住户配置决定是否注入（recall.selfNarration）。
   */
  actorTagging: boolean;
  /**
   * B4 dedup 前置门槛（config-first，缺省 false = 逐位现状：每批先 LLM 判重）。
   * 开启后先用 embedding 余弦筛（≥minCos 才进 LLM 判重），把每批 LLM 调用降到 ≤1.3 次均值。
   */
  dedupPrefilter: {
    enabled: boolean;
    /** 进 LLM 判重的最小余弦（缺省 0.90；clamp 0..1）。 */
    minCos: number;
  };
  /**
   * r7a3 F1 批内近重复预筛（config-first，**缺省开**——这是缺陷修复，不是实验开关）。
   * 病灶：候选召回在向量侧与 FTS 侧都主动排除本批 record_id，prompt 也没有「新记忆之间
   * 互比」段 → 同批两条近重复谁也看不到谁，双双落库且彼此零边（生产 4624 批里同批
   * cos≥0.95 双活 5 组、≥0.90 9 组、≥0.82 21 组）。开启后先用批内 embedding 余弦两两比较，
   * 近重复成组只留「内容更长」的一条，其余标 skip。关闭 = 逐位退回旧行为（排障/回滚用）。
   */
  intraBatch: {
    enabled: boolean;
    /** 判为同批近重复的最小余弦（缺省 0.95；clamp 0..1）。比 dedupPrefilter.minCos 高，因为被 skip 的内容没有第二次机会补回。 */
    minCos: number;
  };
  /**
   * 毒批超时（L1-OUTAGE-20261015 定罪修复）：单次提取 LLM 调用超时 ms。
   * 思考型端点延迟∝prompt 体积（生产实测 13K≈298s 贴线、20K>300s 恒超时）→
   * 大批恒超时 → 游标不推进（F-EV12-1）→ 毒批 5min 死循环。缺省 300_000=逐位现状；
   * clamp 60_000..3_600_000。L1 提取与 L2 场景提取共用本键。
   */
  extractionTimeoutMs: number;
  /**
   * #79 dedup 判重超时（core 三次静默崩溃根修，config-first）：dedup LLM
   * 冲突检测调用超时 ms。崩溃直接前因=LLM 端点超时风暴 × 该路径硬编码
   * timeoutMs:300_000 悬挂堆积。缺省 300_000=逐位现状；clamp 60_000..3_600_000
   * （镜像 extractionTimeoutMs 形态）。
   */
  dedupTimeoutMs: number;
  /**
   * task-83（生产 L0 测试数据卫生 · 抽取侧卫生闸）：命中这些模式的会话不参与
   * L1 抽取（不蒸馏成记忆），也不计入 batch 计数。匹配语义 = **前缀匹配 +
   * `*` 通配**（见 utils/session-ignore.ts），对**行级 session_id 与
   * sessionKey 都生效**。缺省 `DEFAULT_IGNORE_SESSION_PATTERNS` =
   * ["probe-", "session-probe-"]（现网探针/测试会话的实际形态）；
   * 显式配置 `[]` = 关闸（行为与 task-83 之前逐位一致）。
   */
  ignoreSessionPatterns?: string[];
  /**
   * #46 毒批拆分（用户拍板 A，2026-10-17）：scene 抽取失败且批内 >1 条时对半
   * 递归重试（镜像 L1 extractGroupWithSplit 先例）。缺省 false=逐位现状。
   */
  scenePoisonSplit: boolean;
  /**
   * #46 批次上限：scene 抽取前按 memoriesJson 估长（与 scene-extractor.ts:259-267
   * 构造同构）贪心预分批，防巨批。缺省 0=关（单批现状）。
   */
  sceneBatchMaxChars: number;
  /** LLM model for extraction, format: "provider/model" (falls back to OpenClaw default model when omitted) */
  model?: string;
  /** Prompt family for L1 extraction (default: chat). */
  promptMode: MemoryPromptMode;
}

/** Persona (L2/L3) settings — controls scene extraction (L2) and user profile generation (L3). */
export interface PersonaConfig {
  /** Trigger persona generation every N new memories (default: 50) */
  triggerEveryN: number;
  /** Max scene blocks (default: 20) */
  maxScenes: number;
  /** Persona backup count (default: 3) */
  backupCount: number;
  /** Scene blocks backup count (default: 10) */
  sceneBackupCount: number;
  /** LLM model for persona generation, format: "provider/model" (falls back to OpenClaw default model when omitted) */
  model?: string;
  /** Prompt family for L2/L3 prompts (default: chat; code prompts will be wired as they are added). */
  promptMode: MemoryPromptMode;
  /**
   * Per-call reasoning effort for L2 scene extraction (R4 2026-10-06).
   * "none" disables deep thinking; undefined keeps the endpoint default.
   * Chain: cfg.persona.reasoningEffort → SceneExtractor → LLMRunParams.reasoningEffort
   * → providerOptions.openaiCompatible.reasoningEffort.
   */
  reasoningEffort?: string;
  /**
   * A1（P5）L2 触发门（config-first，缺省 enabled:false = 逐位现状：每次调度都跑）。
   * 开启后：未处理 L1 ≥ minPendingL1 **或** 距上次成功 L2 ≥ minIntervalHours 才跑；
   * triggerEveryN 仍作为对话条数上限在前置链路生效。手动强制触发口 = POST /v3/scene/force。
   */
  l2Gate: {
    enabled: boolean;
    /** 未处理 L1 条数阈值（缺省 30；clamp 1..1000）。 */
    minPendingL1: number;
    /** 距上次成功 L2 的小时数阈值（缺省 6；clamp 0.1..168）。 */
    minIntervalHours: number;
    /**
     * F2（2026-11-02）全局速率门：滑动 60 分钟内最多放行几次真实 L2 运行
     * （缺省 0 = 不限，逐位现状）。per-session 条数门仍是第二道；本键只防
     * 「242 个会话各有 ≥30 backlog → 同时全放行」的洪泛。
     */
    maxRunsPerHour: number;
    /**
     * F2 单轮最多放行几个 session 的 L2（缺省 0 = 不限，逐位现状）。
     * 用于把一次 boot recovery 的 242 个会话排成队列，而不是同一 tick 全放。
     */
    maxSessionsPerRound: number;
    /**
     * F2：boot recovery 一次挂载超过该会话数时打 WARN（缺省 50；clamp 1..10000）。
     * 只告警不改行为——用于在日志里留下"这次重启会引发多少 L2 唤醒"的证据。
     */
    bootRecoveryWarnSessions: number;
  };
  /**
   * B3（P5）L2 结构化卡形态（config-first，缺省 structured:false = 逐位现状整篇重写）。
   * 开启后 scene 块 = summary/claims/heat + append-only 事件段，单块上限 maxBlockBytes。
   */
  l2Form: {
    structured: boolean;
    /** 单块字节上限（缺省 4096；clamp 1024..65536）。 */
    maxBlockBytes: number;
  };
}

/** Pipeline trigger settings (L1→L2→L3 scheduling). */
export interface PipelineTriggerConfig {
  /** Trigger L1 after every N conversation rounds (default: 5) */
  everyNConversations: number;
  /** Enable warm-up: start threshold at 1, double after each L1 (1→2→4→...→everyN) (default: true) */
  enableWarmup: boolean;
  /** L1 idle timeout: trigger L1 after this many seconds of inactivity (default: 30) */
  l1IdleTimeoutSeconds: number;
  /** L2 delay after L1: wait this many seconds after L1 completes before triggering L2 (default: 90) */
  l2DelayAfterL1Seconds: number;
  /** L2 min interval: minimum seconds between L2 runs per session (default: 900 = 15 min) */
  l2MinIntervalSeconds: number;
  /** L2 max interval: even without new conversations, trigger L2 at most this often per session (default: 3600 = 60 min) */
  l2MaxIntervalSeconds: number;
  /** Sessions inactive longer than this (hours) stop L2 polling (default: 24) */
  sessionActiveWindowHours: number;
}

/** Recall settings — controls memory retrieval for context injection. */
export interface RecallConfig {
  /**
   * #173-A @evidence（2026-10-31 只读核实，不改行为）：下列键在本轮审计中被列为「疑似死码」，
   * 实读判定为 **按后端/按档休眠，非死码，删前见审计修订 §13.1**（docs/audit/
   * 2026-10-31-open-issues-first-principles.md）：
   *  - nativeMinRRF：仅 native hybrid 后端路消费（storeBackend=sqlite 时休眠）；
   *  - coreRefBoost / graphDiscount / sceneBoost / pprDamping / pprTopK / pprIterations：
   *    生产 yaml 显式写 0 时会被「0 值回落缺省」反向打开通道——删键 ≠ 关通道；
   *  - maxCharsPerMemory / maxTotalRecallChars：代码缺省 0（按设计关），非死键；
   *  - rerank.minScore：本地 yaml 已不钉，缺省取 provider 刻度，改键不改行为；
   *  - importancePenalty：只在 RRF 精确平局组内生效，生效面窄而非死。
   */
  /** Enable auto-recall (default: true) */
  enabled: boolean;
  /**
   * 注入条数上限（注入块行预算的基准）。缺省 10（WP1b 缺省对齐，2026-10-31）：
   * docs/optimization-results.md §24/§25.6 实测 k=10 判对 +4.5pp（单独）、+10.1pp（与口径合用）；
   * 注：三处均为 10（`deploy/global-images/tdai-gateway.base.yaml:159`、
   * `deploy/tencent-cloud/config/core/tdai-gateway.cloud.yaml:140`、本地 `MemoryCore/tdai-gateway.yaml:135`，
   * 2026-10-31 定档；三处已与代码缺省对齐，改动需 #172-③ 真 bench 复核后同步）。
   */
  maxResults: number;
  /**
   * #135 R1（检索融合 spec）：hybrid 候选池上游上限 candidateK（FTS/向量两通道各自取
   * 前 candidateK 进融合）。缺省 undefined = maxResults*3（逐位现状——T1 实测扩池实验
   * 被此隐式上限锁死）；正整数 floor 生效，非法/非有限 = 缺省。
   */
  candidateK?: number;
  /**
   * #135 R2（检索融合 spec）：RRF → 加权融合。缺省 mode="rrf" = 恒等权重
   * （dense/bm25×1、recency/validity×0）逐位现状；"weighted" = 四通道加权和
   * （dense + BM25 + recency 衰减 + validity 状态，权重由 E1 离线拟合产物经
   * config 显式填入；未填项回落 0.4/0.3/0.2/0.1 占位）。非法/负权重逐项回落。
   */
  fusion?: {
    /**
     * "rrf"（缺省）= 逐位现状；"weighted" = RRF 值上加权 + recency/validity 归一分；
     * "normalized"（#137）= **通道内归一化**融合：dense/fact 用余弦（0..1）、bm25 用通道内
     * min-max 分位，合成一个可比的 relevance 做主序，rrfScore 退回去重/平局兜底
     * （#135 实证：合并后的加性小量改不了主序——必须换融合所在层级）。
     */
    mode: "rrf" | "weighted" | "normalized";
    dense?: number;
    bm25?: number;
    /** #137：事实通道权重（normalized/weighted 模式；缺省回落 recall.factChannel.weight）。 */
    fact?: number;
    recency?: number;
    validity?: number;
    recencyHalfLifeDays?: number;
  };
  /**
   * #137（W1 双通道）：事实键平行召回通道（写侧 memory.write.factKey.mode="channel" 建索引）。
   * 缺省 undefined / enabled=false → 通道退出（零调用、零行为变化）。
   */
  factChannel?: {
    enabled: boolean;
    /** 事实通道融合权重（缺省 0.6）：rrf/weighted 模式 = weight × 1/(60+rank+1) 的 RRF 贡献。 */
    weight: number;
    /** 事实通道上游候选上限（缺省 = candidateK）。 */
    candidateK?: number;
    /** 事实通道余弦下限（缺省回落 recall.scoreThreshold）。 */
    minScore?: number;
    /** 只对某些 type 的记录生效（缺省空 = 全类型）。 */
    onlyForTypes?: string[];
  };
  /** Max characters injected for a single recalled L1 memory. 0 disables the per-memory limit. */
  maxCharsPerMemory: number;
  /** Max total characters injected for all recalled L1 memories. 0 disables the total limit. */
  maxTotalRecallChars: number;
  /** F-CLUSTER v2（2026-09-26 拍板）：召回注入行折叠（持续态优先+同文；缺省关=golden A/B 通过后拍板开启） */
  foldClusterEnabled?: boolean;
  /**
   * 余弦最低分门槛。缺省 **0 = 只按名次**（docs/optimization-results.md §28，2026-11-05：
   * LME90 判对 81→83、turn_cov +1.1pp、nDCG +4.3pp、零回归）。语义门槛交给交叉编码器
   * 精排 + maxResults；0.3 在大语料下会剪掉真证据。要回旧行为就设 0.3。
   */
  scoreThreshold: number;
  /**
   * P0-2（issue #2 打分刻度错配）：native hybrid（TCVDB 服务端 RRF k=60）最低融合分
   * 门槛。RRF 融合分为 rank-only 刻度（单通道 top1≈1/61≈0.0164、双通道 top1≈0.0328），
   * scoreThreshold(0.3, 余弦刻度) 对其形同虚设。缺省 undefined/0 = 关（逐位现状，
   * config-first 铁律）；负值视为关。只约束 native hybrid 路（auto-recall / 工具路
   * executeMemorySearch），SQLite fallback 路的 scoreThreshold 全套精排不受影响。
   */
  nativeMinRRF?: number;
  /** Search strategy (default: "hybrid") */
  strategy: "embedding" | "keyword" | "hybrid";
  /** Overall recall timeout in milliseconds (default: 5000). When exceeded, recall is skipped with a warning. */
  timeoutMs: number;
  /**
   * C1（灵魂记忆 spec §2.2）：coreRef 排序加成幅度（**缺省 0 = 关**；WP1b 起与生产 yaml 等值）。
   * 与 priority*1e-6 同族的排序 tiebreak——不参与检索打分、不越过绝对门槛。
   * 负值 clamp 0（宁缺毋滥，不在启动路径抛异常）。
   * 关档只能写 `coreRefBoost: 0`；**不得靠 delete 该行关**（历史缺省 0.05 会反向打开）。
   */
  coreRefBoost: number;
  /**
   * R-A1（结构感知召回 spec §2 R1/R2/R3/R8/R9）：门后排序层结构信号六开关。
   * 默认值 = spec §2（timeBoost 0.05 / recencyBoost 0.03 / sigWeight 0.03 /
   * inferredPenalty 0.1 / reinforcementWeight 0.03 / moodBoost 0=关）；
   * 0 = 该通道完全退出；负值 clamp 0（沿 coreRefBoost 模式），inferredPenalty 另设
   * 上界 1（防负 rankKey 翻转排序语义）。全 0 时与基线排序逐位一致（关断矩阵）。
   */
  timeBoost: number;
  recencyBoost: number;
  sigWeight: number;
  inferredPenalty: number;
  /**
   * P1-T7（worthiness importance，spec §6）：importance 降权嵌套组。
   * 缺省 enabled:false = 零行为变化；penalty 缺省 0.3、clamp [0,0.9]
   * （1 会把 ≤4 的记忆乘成 0 分沉底，spec 拍板不许；enabled 才真正改排序）。
   * 用户 2026-10-14 拍板：shadowMode 配置项整体移除——开启即真实降权，
   * journal gates.importancePenalty 仍保留 raw/penalized 双分量观测。
   */
  importancePenalty: { enabled: boolean; penalty: number };
  /**
   * #135 R3（bench/recall-opt）：查询时间感知——query 含当下时态标记
   * （now/currently/现在/目前/最新…）时对「当下成立」的记忆行 +boost。
   * 铁律：enabled 缺省 false = 排序逐位现状（先测后开）；
   * boost 缺省 0.08（结构信号加性量级，与 timeBoost 同族）；recentDays 缺省 30。
   */
  presentTemporal: { enabled: boolean; boost: number; recentDays: number };
  reinforcementWeight: number;
  moodBoost: number;
  /**
   * R-A2（结构感知召回 spec §2 R4）：图一跳通道——边强度门槛（默认 0.5，clamp [0,1]）。
   * 低于该强度的 l1_links 边不入候选池（宁缺毋滥）。
   */
  graphMinStrength: number;
  /**
   * R-A2（R4）：邻居派生分折扣（**缺省 0 = 图通道完全退出**；WP1b 起与生产 yaml 等值）。
   * 0 = getNeighbors 零调用（spec §3 失效即关）；关联路不适用绝对门槛，
   * 以 `[graph:kind]` 标注自证身份（T2 门/T14 租户过滤照常）。
   * 关档只能显式 0；不得靠 delete 该行（历史缺省 0.6 会反向打开通道）。
   */
  graphDiscount: number;
  /**
   * R-A2（spec §2 R6）：场景路由加成（tiebreak 层，**缺省 0 = 关**；WP1b 起与生产 yaml 等值）。
   * query 含候选池中出现的 scene_name → 该场景（含层级前缀子场景）记忆 +sceneBoost。
   * 关档只能显式 0；不得靠 delete 该行（历史缺省 0.04 会反向打开通道）。
   */
  sceneBoost: number;
  /**
   * R-A3（性能速赢 E1，spec §4）：query embedding TTL 缓存毫秒（默认 60_000，<=0 关）。
   * key=query 原文；命中免外呼（同轮多路归一）。缓存不改变任何检索输入。
   */
  queryEmbeddingCacheTtlMs: number;
  /**
   * R-A3（E3）：同 session 同 query 注入块复用 TTL 毫秒（默认 300_000 = 5min，<=0 关）。
   * 确定性：上轮 query 与本轮**全等**才复用（不做模糊匹配）。
   */
  sessionReuseTtlMs: number;
  /** GROW-EVO P2（§2.3）：召回默认排除失效记忆（valid_end ≤ now）。缺省 true（spec 拍板①：现存库无失效行 = 逐位不变）。 */
  excludeInvalidated: boolean;
  /**
   * A3（P1，2026-11-02）：agent 自述行的注入面过滤（config-first，缺省 false = 逐位现状）。
   * 写侧命中自述形态的记忆带 `metadata.actor="agent"`（`extraction.actorTagging`）；
   * 开本键后这类行不进注入候选（省预算给用户/项目事实），但**查询自指**
   * （`isAssistantRecallQuery`："你刚才说了什么"）时不过滤——那正是用户要的。
   * 读侧只做一次按 recordId 的 metadata 读（≤20/片），fetch 失败 = 全部按未知保留。
   */
  selfNarration: {
    enabled: boolean;
  };
  /**
   * #136（W2 软失效）：效期判定模式。hard = 逐位旧行为（失效/未来生效行直接排除）；
   * soft = 效期作为融合特征——expired 行降权保留（排到生效行之后、被预算挤出），
   * 只有查询显式问"现在/最新"且池里存在更新的有效行时才硬丢。
   * 缺省 hard（零行为变化）；#136 验证档用 soft。
   */
  validity: {
    mode: "hard" | "soft";
    /**
     * #148：soft 档 expired 行的降权系数（clamp [0,1]，缺省 0.5）。1 = 不降权（只排序不惩罚），
     * 0 = 直接沉底。乘子在 validity-policy 的 resolveSoftValidityPenalty 单点解析，两路同源。
     */
    softPenalty: number;
    /**
     * #148：soft 档下"查询问当下 + 池里存在取代它的更新行"是否允许硬丢（缺省 true = #136 口径）。
     * false = 这类行也只降权保留（更保守，不误删）。
     */
    hardOnPresentIntent: boolean;
  };
  /** GROW-EVO P3 R10（§3.2）：情感显著度权重（缺省 0 = 恒等；实验轨）。 */
  emotionSalienceWeight?: number;
  /**
   * V2-1（引擎二 PPR spec E2.1）：PPR 阻尼系数 d（默认 0.85，clamp [0,1]）。
   * r^(t+1) = d·M·r^(t) + (1-d)·p；0 = r 恒等于种子分布（无非种子质量 = 图通道退化关断）。
   */
  pprDamping: number;
  /**
   * V2-1（spec E2.1）：非种子候选上限 pprTopK（默认 10，clamp [0,100]，取整）。
   * 0 = 零图候选（0 可设 = 通道关断矩阵延续）。
   */
  pprTopK: number;
  /**
   * V2-1（spec E2.1）：PPR 最大迭代轮数（默认 30，clamp [1,100]，取整）。
   * 收敛阈值固定 1e-6；游走展开式下长度 > 迭代数的游走贡献恒零（图构建 BFS 深度同源）。
   */
  pprIterations: number;
  /**
   * V2-2（引擎一 查询自动扩展 spec E1.1）：LLM 语义邻域扩展配置。
   * enabled=false / LLM 不可用 → 通道退出；失败/超时 → 无扩展原 query 照常（E1.4 退化）。
   * maxTerms clamp [1,32] 取整；ttlMs<=0 关缓存；timeoutMs 下界 1000。
   */
  queryExpansion: {
    enabled: boolean;
    maxTerms: number;
    ttlMs: number;
    timeoutMs: number;
    /** 2026-10-19 热路径改造：hybrid-fallback 路扩展词等待帽（ms，0=旧行为全额等待）。
     *  LLM RTT 实测 2.2-2.4s > 热路预算；帽内未返回→本请求零扩展照常检索，
     *  promise 后台完成落 TTL 缓存（下轮同 query 即时命中）。缺省 1500。 */
    hotPathTimeoutMs: number;
    /** 扩展失败负缓存 TTL（ms，0=关）：LLM 故障/超时后短周期内直接短路 []，
     *  不逐请求重付 RTT。缺省 30000。 */
    negativeTtlMs: number;
  };
  /**
   * B3（W4 查询改写）：把「这一轮短句、带指代的话」结合最近几轮用户原话，改写成一句
   * 自足的检索查询，只用于检索侧（向量/FTS/精排）。意图判定、时间窗、当下时态、
   * assistant-recall 路由与结论层仍吃原文——改写是为了补对象，不是为了改意思。
   *
   * LLM 只是加分项：timeoutMs 帽内没返回就用本地拼接（stitch），所以 enabled=true
   * 不等于「必然多等一个 RTT」。maxTurns clamp [1,8]；timeoutMs 下界 300；
   * maxChars 下界 40；triggerMaxChars 下界 0（0 = 只按标记触发）。
   */
  queryRewrite: {
    enabled: boolean;
    maxTurns: number;
    timeoutMs: number;
    ttlMs: number;
    negativeTtlMs: number;
    maxChars: number;
    triggerMaxChars: number;
  };
  /**
   * V2-3（引擎三 E3.1）：探索位——最终排序后、截断前，结构命中且 recall_count < 池内
   * 中位数的低频候选占末席 + [explore] 标注（默认 true，false = 通道退出）。
   */
  exploreSlot: boolean;
  /**
   * V2-3（引擎三 E3.2）：分析型 query 结论层放宽——追加 significance top-5 durative 结论
   * （无需 scene/text 命中；默认 true）。
   */
  conclusionRelaxedForAnalytical: boolean;
  /**
   * Task CAL C1（brief 裁决）：结论层注入前截断——selectL2Conclusions 产出后、注入前
   * 按 maxCharsPerMemory 截断（默认 2000 字符/块，0=不截断）+ 尾部 `…[截断:原文N字]` 标注。
   * 修首跑 F1：巨型场景块摘要（21,660 字符）无截断注入 → 万词面通用匹配器。
   * 纯注入层截断：不碰绝对门槛/九通道排序逻辑（R7 不变式零变化）。
   */
  conclusionLayer: {
    /**
     * 审查修补 I①（关断矩阵纪律）：R7 结论层总开关（缺省 true = 现行为）。
     * false = 结论层整体退出（候选零收集/选择零执行/V2-3 放宽零触发），下游沿
     * "无 L2 命中退化"同一既有路径，输出与 R7 前基线逐位一致。
     */
    enabled: boolean;
    maxCharsPerMemory: number;
    /**
     * Batch B F2（2026-10-20 · issue #76）：结论行截断模式——"chars" 码点中句（现状）|
     * "sentences" 句界整句保留；缺省/非法回落 "chars" = 逐位现状。
     */
    truncateMode: "chars" | "sentences";
    /**
     * Batch B F2（2026-10-20 · issue #76）：结论层注入总预算（所有结论行合并字符上限）。
     * 缺省 undefined = 关 = 逐位现状；负/非有限 → 0（关）；正数 floor。行级配额 =
     * floor(min(maxTotalChars/count, maxCharsPerMemory))（allocateConclusionPerLineChars）。
     */
    maxTotalChars?: number;
    /**
     * v18-c（何晨拍板「全做」2026-10-05）：结论块低密度门——句子级去重保留率下限（0-1；
     * undefined/0 = 关 = 逐位现状；>1 clamp 1）。门在 selectL2Conclusions 候选循环内：
     * conclusionUniqRatio(content) < 阈值 → 跳过取下一名（宁缺毋滥 + 让位语义）。
     * 背景：低密度自指回放块（「同源再交付无新增仅维护热度」句式高频重复）吃满
     * halfLimit 结论层配额（v18 取证 §13 ③）。
     */
    minUniqRatio?: number;
    // #99 F1（2026-10-25）：原 textHitMaxTokenRatio（issue #2 万词面 token 剔除门）退役——
    // 候选集占比自指病灶：候选经 buildFtsQuery FTS 预筛天然含查询 token，占比恒≈1，
    // 最贴题 token 反被剔（P3 结论层 0 行）。键三面退役（类型/解析/yaml），历史 yaml
    // 残留此键被解析器静默忽略；万词面降权回归 idfWeighted 排序消歧（下键）。
    /**
     * 审查修补 I③（TTL 解耦）：幂等结论层缓存 TTL 毫秒。缺省（未配置）= 回落
     * sessionReuseTtlMs 保持现行为；显式 0 = 关（每次重组，不缓存）；负值 clamp 0。
     */
    cacheTtlMs?: number;
    /**
     * #53（2026-10-19）：L2 结论层 textHit IDF 加权排序（缺省 false = 逐位现状）。
     * true = selectL2Conclusions 同 source 层内按 batch 相对 IDF 分降序稳定重排
     * （稀有 token 命中者先于万词面命中者）；层级序与平分保序不变。确定性纯函数。
     */
    idfWeighted: boolean;
    /**
     * R71-A1（2026-10-19）：work_fact 候选 bm25 预地板（legacy 绝对分口径）——raw
     * relevance（=-FTS5 rank）低于此值的候选在进选择器前剔除。缺省 undefined/0 = off。
     * #99 F2（2026-10-25） legacy 化：BM25 分为语料相对值（非可比绝对值），库增长使绝对门
     * 语义漂移（l1_archive 已 6444 行）；新部署用 minBm25RelRatio 相对门，本键保留作未迁移
     * 部署兜底（行为逐位不变）；与 minBm25RelRatio 并存时相对门优先。
     */
    minBm25Rel?: number;
    /**
     * #99 F2（2026-10-25）：work_fact 候选 bm25 预地板相对化——门槛 = α×topRel
     * （topRel=本候选池最大 raw rel），α∈[0,1] clamp。刻度无关（BM25 分为语料相对值，
     * search-at-depth ch3-s2），库增长免重定标；α∈[0.3,0.5] 起步（票面，现值 0.4）。
     * 与 minBm25Rel 并存时相对门优先；缺省 undefined/0 = off（legacy minBm25Rel 独立生效）。
     */
    minBm25RelRatio?: number;
    /**
     * #138（2026-10-28）：结论行条数上限（结论层额度）。缺省 undefined = 运行期取
     * floor(maxResults/2)（= R7 §1 预算对半切公式，逐位现状）。显式数值 floor + 非负 clamp；
     * 0 = 结论层零行（经验层全额）。与 smallToBig.maxExtraLines 是同一预算的两个旋钮：
     * 本键管「摘要行」，maxExtraLines 管「每张卡随附的源证据行」。
     */
    maxConclusions?: number;
    /**
     * #138（2026-10-28）：结论层查询路由——"off"（缺省，逐位现状）| "assistantRecall"。
     * assistantRecall = 当查询在「回忆 assistant 自己先前的输出」（you said/recommended/wrote…）
     * 时整层跳过结论层（user 侧事实卡对这类问题系统性不相关，注入只会挤掉承载答案的 assistant 轮），
     * 预算全额还给经验层。判定纯规则（src/core/recall/query-intent.ts），无模型调用。
     * #141（2026-10-28）新增 "intent"：按查询意图（temporal/exact-fact/update/aggregate/
     * preference/assistant-recall）分阶段分配表示预算——结论预算、经验层顺序、成对约束与
     * 表示仲裁都由 INTENT_POLICY 派生（见 query-intent.ts）。缺省仍 off（不改变现行为）。
     */
    routing: "off" | "assistantRecall" | "intent";
    /**
     * #141（2026-10-28）：结论「必带源证据」约束——"off"（缺省，逐位现状）| "require"。
     * require = 每条入选的 work_fact 结论必须在 smallToBig 回捞里拿到 ≥1 条 part_of 证据行；
     * 拿不到的（缺边/证据被预算裁掉）让位给经验层——「无源证据的摘要」比原文信息更少（#155）。
     * 只在 smallToBig.enabled=true 时生效（否则全体让位等于关层）。结论层路由为 intent 时
     * 由 INTENT_POLICY.pairing 决定是否强制；本键是全局强开（任一为 require 即生效）。
     */
    pairing?: "off" | "require";
    /**
     * #141（2026-10-28）：复合单元槽位成本（smallToBig.budget="slot" 时生效）。
     * 结论 1 槽 + 其必带源证据 0.5 槽 = 1.5（缺省）；clamp [1,3]。
     * 见 src/core/recall/layered-budget.ts 的 computeSlotBudget。
     */
    slotCost?: number;
    /**
     * #141（2026-10-28）：表示仲裁——"off"（缺省，逐位现状）| "redundant"。
     * redundant = 与已选经验层原文行语义重复（token 覆盖率 ≥ arbitrateThreshold）的结论行让位，
     * 槽位还给经验层：原文既有答案又有时间戳与说话人，比摘要信息量大。这是「同一知识的两种
     * 表示」的正面解（不是靠关掉结论层回避）。结论层路由为 intent 时由 INTENT_POLICY.arbitrate
     * 决定；本键是全局强开（任一为 redundant 即生效）。
     */
    arbitrate?: "off" | "redundant";
    /** #141：表示仲裁冗余阈值（缺省 0.75，clamp [0,1]）。 */
    arbitrateThreshold?: number;
    /**
     * R71-A2（2026-10-19）：结论层 rerank 语义门（主门）。mode 缺省 "shadow"
     * （shadow-first：只记录不过滤，journal gates.conclusionRerank 观测定标后切 enforce）；
     * "enforce" = score < minScore 的选中结论在幂等指纹缓存前剔除；"off" = 零开销。
     * minScore 按 provider 刻度定标（local logits 缺省 -1.0；经验层 -2.0 对结论层实测
     * 太松——设计 §2.2）。门 wiring 与经验层同源（resolveRerankWiring+rerankDeps）。
     * #99 F3（2026-10-25）：local logit 在门边界 sigmoid 归一 0..1 后对门槛（minScore 仍按
     * provider 原生刻度声明，门槛同变换 sigmoid(minScore)，单调等价）；enforce 全员低于
     * 阈值时降级旁路不清零（journal degraded 归因）。
     */
    rerankGate?: { mode: "off" | "shadow" | "enforce"; minScore?: number };
  };
  /**
   * #179（2026-11-02）：分层选线尺——层内按名次取前 keepRatio、每层至少 minPerLayer 条、
   * 层间不竞争（纯函数 src/core/recall/selection/layer-ruler.ts），外加标定地板
   * （查询×无关行相似度分布 p95）。**代码缺省 = 今天行为**（off / 0.67 / 1 / null）：
   * 上线切换是「把 mode 写进生产配置 override」，不是改代码缺省（回退 = 一行改回 off）。
   * floor 显式声明 {model,dims,value}：与当前 embedding 端点的 model@dims 不符即视为
   * 未标定（不拿别家模型的地板砍行）；标定产物命中时 journal floorSource="calibration"。
   */
  layerRuler?: {
    mode: "off" | "shadow" | "enforce";
    /** 层内保留比例（clamp (0,1]；缺省 0.67）。 */
    keepRatio: number;
    /** 每层下限条数（≥1；缺省 1）——名次切是公平机制，压缩真正来自地板。 */
    minPerLayer: number;
    floor: { model: string; dims: number; value: number } | null;
    /**
     * v2（2026-11-02）：名次折扣 λ（缺省 0 = 纯余弦现状）。rankScore = cos − λ·log10(1+chars/100)，
     * 只影响层内名次与预算，floor/margin 仍判原始 cos。实测 λ=0.06 把 golden hi 召回
     * 0.75→0.90（长「批次总结」被压到短事实之下）。
     */
    lengthLambda: number;
    /** v2：层内相对 margin（原始 cos 刻度；null = 不裁，缺省=现状）。低于本层最高分 − Δ 的丢。 */
    margin: number | null;
    /** v2：近重复抑制阈值（余弦，null = 不裁，缺省=现状）；与已留者 ≥ 阈值即丢。生产实测重复对 0.938。 */
    dedupeSim: number | null;
    /**
     * v3（2026-11-02）：单轮选线预算（毫秒，缺省 300 = 规格验收门 e）。到点整段 bypass。
     * 实测远端 embedding RTT 111-382ms（p50≈175、p75≈300），300ms 预算下「查询嵌入一次」
     * 就可能超时 → 选线恒降级为原序截断（名次与地板失效）。生产值 800 = 查询嵌入 + 一批候选。
     */
    budgetMs: number;
  };
  /**
   * #179：注入装配口径（与选线尺独立）。
   *
   * 2026-11-03（LME90 归因）：**缺省即标准行为，不再要求部署方在配置里填数字**——
   * 实测同一 90 题：块预算 600 时 genCorrect 0.40、1200 → 0.667、1600 → 0.744、2400 → 0.778；
   * 自指预算 self:1 会让 13 道自指题在超长首行上撞成空块。
   * 2026-11-04 重标定（回填 + 证据窗填满 + 会话份额落地之后）：预算不再被「一条长轮独占」
   * 卡住，6000 档实测 genCorrect 0.922 / refused 5.6%（83/90，同库同判官），2400 档同码
   * 74–76/90。旧曲线（3600 → 0.789）测于窗/回填之前，窗填不满时加预算买不到覆盖，故已作废。
   * 缺省值 = 标准档：maxChars 6000、budgetByIntent{empty:0, continuation:1, self:null, info:null}。
   * 配置项只作**回滚/实验**用途：显式写 null 才表示该维度不限。
   *
   * foldIdentical = 同会话相邻「回合」注入行逐字节相同 → 折叠为 0 行（端点路不参与台账）。
   */
  injection?: {
    foldIdentical: boolean;
    budgetByIntent: { empty: number | null; continuation: number | null; self: number | null; info: number | null };
    /** v2：单行渲染上限（码点；null = 不截断，缺省=现状）。句界收口，截断不改判定。 */
    maxLineChars: number | null;
    /**
     * v3：本轮注入总字符预算（null = 不限，缺省=现状）。
     * 与 budgetByIntent 的行数配额叠加：选线后按名次装填，装不下的记 droppedBy.chars。
     */
    maxChars: number | null;
  };
  /**
   * #78 R-b（2026-10-25，survey F4 small-to-big 下半段）：结论卡身世回捞——读面独立开关
   * （不挂 conclusionLayer 语义）。开启时 work_fact 结论候选命中后按 recordId 单跳回捞
   * part_of 证据行，作预算内附加「上下文行」注入（行形态 `- [上下文|场景] 内容`）；
   * maxExtraLines 全局帽（缺省 2），附加行挤经验层配额 ⇒ 注入总行数 = maxResults 恒定。
   * 代码缺省关（enabled 缺省 false = 逐位现状）；部署 yaml 显式开（#77 三键同款）。
   * maxExtraLines 负值 → 0（=关）；非数字/非有限回落缺省 2。
   */
  smallToBig: {
    enabled: boolean;
    maxExtraLines: number;
    /**
     * #138（2026-10-28）：上下文行的预算归属——"shared"（缺省，逐位现状）= 上下文行与结论行
     * 一并计入结论行总数、共同挤经验层配额（context 多 → 经验层 0 行）；
     * "additive" = 上下文行只挤「结论层」之外仍按 maxResults 保底经验层：
     * experienceLimit = max(0, maxResults − 结论行)，上下文行不计入 → 注入总行数
     * ≤ maxResults + maxExtraLines（摘要+源证据成对，不以牺牲原文行为代价）。
     * #141（2026-10-28）"slot" = 复合单元记账：一条结论 + 它必带的 1 条源证据记 1.5 槽
     * （conclusionLayer.slotCost），经验层额度 = maxResults − 全部复合单元槽位；
     * 结论行与上下文行都不额外挤经验层（各自已在槽位里记账），注入总行数 ≈ maxResults。
     */
    budget: "shared" | "additive" | "slot";
    /**
     * #138（2026-10-28）：回捞证据行的查询相关性排序（缺省 true）。true = 对每张卡按
     * 查询 token 命中数（去重计数）在它的 part_of 证据行里挑最相关的一条先注入，
     * 且第一轮每卡只取 1 条（成对回捞）；false = 逐位旧行为（按 store 返回序填满帽）。
     * 纯确定性（无时钟/无随机/无外呼）。
     */
    relevanceRanked: boolean;
  };
  /**
   * Batch C C-b（#77 伴生，2026-10-20 · survey F6b）：检索期重算时间衰减乘子——
   * compositeScore timeProx 因子 × 0.5^(ageDays/halfLifeDays)（MemOS 对标 30d 半衰期；
   * 永不归零 floor 0.05 = never-a-filter：陈旧只降权绝不埋没，不构成绝对门槛）。
   * 缺省 enabled=false = 逐位现状（config-first）；halfLifeDays 非有限/负 → 30。
   */
  ageDecay: { enabled: boolean; halfLifeDays: number };
  /**
   * B1 生产化（bench/recall-opt G1-a）：注入块时间序打包——开启后注入块内的记忆行
   * 按行首时间前缀升序（旧→新）重排（无前缀行垫尾，稳定），替代语义分数序。
   * 依据：LME90 配对实验（docs/optimization-results.md）语义序会把 knowledge-update
   * 的旧值压过新值（hurt 9/23）。缺省 false = 逐位现状（分数序）。
   */
  injectTimeSort: { enabled: boolean };
  /**
   * B1 生产化（bench/recall-opt G1-b）：注入块包裹语。legacy = 现行文案（含「仅作为
   * 参考」贬抑措辞）；neutral = 中性包裹 + 证据不足时如实说明的指引。
   * #172-②（2026-10-31）：新增 "calibrated" = 不写「仅作参考」、不诱导拒答，直接指示
   * 「据此回答；信息不足再说明」（docs/optimization-results.md §24.9）。
   * WP1b（2026-10-31）：**缺省 legacy → calibrated**（前两档都在先声明「可能不相关」，
   * 拒答占深池 A 臂错误的 75%）。未知值回落缺省；三档文案与缺省常量单一源 =
   * core/recall/inject-wrapper.ts。回滚：yaml 显式 injectWrapper: legacy。
   */
  injectWrapper: InjectWrapperMode;
  /**
   * #169 证据包（缺省关）：命中行按「turn + 同会话相邻窗」向外扩邻接行，随注入块一起给
   * 作答模型（工具路本轮不扩）。零 schema 变更：邻接靠 l1_records.session_id + timestamp_str
   * 现算；必须有时间窗——实测同 session 相邻行 40.8% 不同场景、±3 位置邻接 33% 超 30min。
   * 缺省 enabled=false = **等读数，不是否决**：先按 run-r169-evidence-pack.sh 四档
   * （+0/+1/+2/+3）跑出读数再翻转；台账登记 docs/ops/config-default-ledger.md（归口 #169）。
   * 键在、gates 观测在（recall.gates.evidencePack 恒出现）、四档脚本在 ⇒ 不是半成品。
   * 纯函数与判据见 core/recall/evidence-pack.ts。
   */
  evidencePack: {
    enabled: boolean;
    /** 每侧位置窗口，0..3。 */
    adjacent: number;
    /** 时间窗（分钟），0 = 不限。 */
    windowMinutes: number;
    /** 单次召回邻接行总帽。 */
    maxExtraLines: number;
    /** 单会话行数上限，超过则整段不扩。 */
    maxSessionRows: number;
  };
  /**
   * Batch C C-b（#77 伴生）：timeProx 时间锚回退——occurredAt 缺失时以记录 createdAt
   * 折算时近因子（治 work_fact 大面积空 occurred_at 期的时近信号全失）。缺省 false
   * = 逐位现状（无实证不加成，R1 口径不变）。
   * ⚠️ 依赖提示（WP1b 核实）：本键只有在组合精排的 timeProx 权重 > 0 时才有意义；
   * 生产两份 yaml 都是 `rerankWeights.timeProx: 0`（tdai-gateway.yaml:212、cloud 同段）
   * ⇒ 即使置 true 也不改变任何分数。不是死码（auto-recall.ts 有消费点），删它=删可复现
   * 实验档，故保留；要真生效必须先给 timeProx 权重读数（归口 #135/#154 台账）。
   */
  timeProxFallbackEnabled: boolean;
  /**
   * R71-C（2026-10-19）：fts-only 降级注入帽——向量路死（ftsHits>0 ∧ embeddingHits=0 ∧
   * strategy≠keyword）时注入块（结论+经验合计）从尾部裁到此帽内（结论前置=头部保留
   * 优先）。缺省 2（无结果兜底；0=off=逐位现状）。非降级路径零触碰。
   */
  ftsOnlyInjectCap?: number;
  /**
   * #54（2026-10-19）：召回注入动态 topK——按经验层 scores 分布的 elbow（最大相邻
   * 落差）收缩注入条数（只缩不扩）。缺省 enabled=false=逐位现状（固定条数注入）。
   * 刻度无关（纯相对落差，兼容 cosine/RRF 两种 scores 量纲）；scores 缺席（keyword
   * FTS 路无平行分数）不切；span<=0（全同分/非降序）不切。确定性纯函数
   * dynamicTopKCount（recall-dynamic-topk.ts），调用点 auto-recall.ts R7 经验层切片后。
   */
  dynamicTopK: {
    /** 总开关（缺省 false = 逐位现状）。 */
    enabled: boolean;
    /** 保底条数（clamp [1,50]，先 floor；缺省 2）——elbow 不会切到低于此值的注入。 */
    minTopK: number;
    /** elbow 门槛：最大相邻落差 ≥ dropRatio × (首分-末分) 才切（clamp [0.01,1]；缺省 0.5）。 */
    dropRatio: number;
  };
  /**
   * RV2（task RV2-2，brief 裁决）：精排重设计 = 相关度主导组合分四因子权重
   * compositeScore = 0.70×relevanceNorm + 0.15×timeProx + 0.10×sigNorm + 0.05×coreRefHit。
   * relevance = 候选相关度分池内 max 归一（直接命中=fused score；图候选=派生分
   * maxHitScore×graphDiscount×pprNorm——同量纲同尺度，E2.1 派生分=相关度折扣分）；
   * timeProx = occurred_at 时近性 1/(1+ageDays)；significance = 0..1；coreRef = 标签命中 0/1。
   * 契约：relevance 主因子 ≥70%、结构因子合计 ≤30%；负值 clamp 0；全 0 = 权重信号关断
   * 恒等；**relevance=0 = 退化纯时间/显著排序（预期行为变更，登记）**。
   */
  rerankWeights: {
    relevance: number;
    timeProx: number;
    significance: number;
    coreRef: number;
  };
  /**
   * DS-RECALL-MERGE-001（合并召回 · 核心单点）：/v3/recall 端点配置。
   * enabled 缺省 false = 逐位现状（端点 404，代理走旧路 /v3/atomic/search 自行组装）；
   * yaml 显式开启后，MemoryProxy 瘦传输链路（TdaiL1RecallInjector → /v3/recall）才生效。
   */
  v3Recall: {
    /** 总开关（缺省 false = 逐位现状；enabled=false 时端点返回 404 + 明确错误信息）。 */
    enabled: boolean;
    /** 端点内召回超时毫秒（缺省 5000，与 recall.timeoutMs 同族；超时 → 504，代理降级旧路）。 */
    timeoutMs: number;
    /**
     * task-100（预算内降级）：L1 检索（向量腿）预算毫秒。缺省 2000，clamp [200,15000]；
     * 0 = 关闭预算（逐位旧行为：向量腿想跑多久跑多久）。
     * 计时起点 = 请求进入 handleRecall 的 tStart，**不是** L1 腿自己开始算——
     * 预算按「整条 recall 里我还能给 L1 多少」理解（scene/L2 已花掉的不重复扣）。
     */
    l1BudgetMs: number;
    /**
     * task-100：向量腿超预算/抛错时的回落策略。
     * 'fts'（缺省）= 用已算完的 FTS 腿结果继续组装（不 504、不空块），meta.degraded='fts'；
     * 'none' = 不回退（逐位旧行为：等到向量腿结束或端点超时 504）。
     */
    l1Fallback: "fts" | "none";
  };
  /**
   * P1 召回质量（spec §4.3，task-1）：召回精排 rerank provider 面（memory.recall.rerank.*）。
   * 与上方 rerankWeights（RV2-2 进程内组合分四因子）是**不同概念**——本组是云/本地
   * 精排 provider 配置。铁律：enabled 缺省 false + provider 缺省 none = 逐位现状
   * （config-first 关断矩阵；yaml 显式开启前任何调用方拿不到精排通道，接线在 Task 2）。
   */
  rerank: RecallRerankConfig;
  /**
   * B2-b（bench/recall-opt）：精排后 MMR 多样性重排（memory.recall.mmr.*）。
   * 铁律：enabled 缺省 false = 逐位现状；只对精排 pass 池做多样性**重排**
   * （垫尾/预算/门槛语义全部不变；近重复用字符 bigram Jaccard，零新增外呼）。
   */
  mmr: {
    /** 总开关（缺省 false = 逐位现状）。 */
    enabled: boolean;
    /** 相关性-多样性权衡（缺省 0.7，clamp [0,1]；1=纯相关序，0=纯多样性）。 */
    lambda: number;
  };
}

/**
 * P1 召回质量（spec §4.3，task-1）：rerank provider 配置键集。
 * 校验沿 embedding 先例（同文件）：云端 provider 缺 apiKey → configError +
 * enabled 强制 false（不在启动路径抛异常）；非法 provider → 回落 none + configError。
 */
export interface RecallRerankConfig {
  /** 总开关（缺省 false = 逐位现状；开启即真实生效——shadowMode 已按用户 2026-10-14 拍板移除）。 */
  enabled: boolean;
  /** provider（缺省 none = skip）。local 为 Task 3 可插拔 id（落地前工厂显式返回 null）。 */
  provider: "siliconflow" | "dashscope" | "local" | "none";
  /** 云端 provider API Key（siliconflow/dashscope 必填；缺失 → configError + enabled 强制 false）。 */
  apiKey: string;
  /** 端点覆盖（缺省 "" = provider 官方端点；dashscope 业务空间专属域经此设置）。 */
  baseUrl: string;
  /** 模型覆盖（缺省 "" = provider 推荐档：siliconflow Qwen/Qwen3-Reranker-0.6B / dashscope qwen3-rerank）。 */
  model: string;
  /** 单次精排 HTTP 超时毫秒（缺省 800；负值 clamp 0——沿 v3Recall「语义自毁不拦 loud 显形」先例）。 */
  timeoutMs: number;
  /** 送精排的候选池大小（原 topK 5 扩池至此，精排后取回 topK；缺省 32，clamp [1,100] 取整）。
   *  #145（2026-10-29）：深池缺省（#135 deep105 档）——浅池 12 只扩池不加 floor 无收益（T1 Δ=0），
   *  池深是「不误杀 + 留给锚点翻盘」的前提，真正的裁剪靠 candidates cap 与题内相对尺子。 */
  candidates: number;
  /**
   * #135 R4（bench/recall-opt）：精排作用模式（缺省 "rerank" = 逐位现状）。
   * "filter" = 过滤器化：provider 打分后仅按门槛 floor 剔除不达线行、不清排（保原序）。
   * bench V2 host 侧实证：floor=-7 无增益；生产应 ≤-10.5（logit 刻度）或校准概率门槛。
   * 非法值回落 "rerank"（config-first 沿 provider 先例）。
   */
  mode: "rerank" | "filter";
  /**
   * #144（2026-10-29）：mode="filter" 下**用什么尺子**判定保留行（缺省 "floor" = 逐位现状）。
   *
   * 为什么需要：provider 原始分量纲既非概率也非题间可比——LME90 实测 gold 与噪声的绝对分
   * 分布重叠区极宽（floor 每收紧 1 logit，gold 误杀与噪声丢弃同步上升，AUC 虽 0.836 但
   * **绝对阈值**挑不出「本题的噪声尾巴」）。题内相对规则只用同一题的分数序：
   *  - "floor"    = score ≥ minScore（旧行为，绝对刻度，provider 换版即失效）；
   *  - "margin"   = score ≥ 题内 top1 − filterMarginTop（跟随题内整体平移；注意参数仍是
   *    provider 原生**刻度单位**，换 provider 后 8 这个数要重估——它只对题间平移稳健）；
   *  - "quantile" = 保留题内分数最高的 ceil(已评分候选数 × filterKeepRatio) 条
   *    （按**条数比例**裁，与刻度单位无关，换 provider/换模型不需要重调；保留原融合序）。
   * 实测（LME90 90 题 / 997 候选，见 docs/optimization-results.md §19）：quantile 0.5 与
   * margin 8 在「保留 37% 候选」处 gold 误杀 12.8%/10.5%，显著低于绝对 floor −7 的 15.8%；
   * 非 floor 规则下 minScore 不参与判定（避免两把尺子互相盖）。
   */
  filterRule: "floor" | "margin" | "quantile";
  /** filterRule="margin"：保留题内 top1 − margin 以内的行（缺省 8，provider 原生刻度单位；
   *  非有限或 ≤0 → 回落缺省 8）。换 provider 后需按新刻度重估，否则可能恒不裁或裁光。 */
  filterMarginTop: number;
  /** filterRule="quantile"：保留题内分数前 keep 比例的已评分候选（缺省 0.5；非有限或 ≤0 → 回落 0.5，
   *  >1 clamp 1）。分母只数**已评分**候选——provider 截断漏排的行无条件保留，故实际 kept 比例可能高于
   *  本值（这条在 provider 端截断时才会发生，见 auto-recall 的 keepByFilter）。 */
  filterKeepRatio: number;
  /**
   * 相关度门槛（缺省 #145 起**按 provider 刻度**取值：local = −10.5 logit，云 provider =
   * sigmoid(−10.5) ≈ 2.75e-5；任意有限数透传——负值合法，local logits 刻度门槛可为负）。
   * −10.5 在实测分布左侧 ≈ 不筛：不误杀 gold，但也别指望它丢噪声（#144 复核）。
   * #99 F3（2026-10-25）：本键恒按 provider 原生刻度声明（local=logit，云 provider=0..1）；
   * 门边界 local logit 先 sigmoid 归一 0..1、门槛同变换 sigmoid(minScore)（单调等价）；
   * 全员低于阈值不清零——回退未重排顺序（journal gates.rerank degraded 归因）。
   */
  minScore: number;
  /** provider:"local"（Task 3 transformers.js 本地模型）参数。 */
  local: {
    /** 模型目录（缺省 "" = 运行期 dataDir/models/reranker/Xenova/bge-reranker-base）。 */
    modelDir: string;
    /** 空闲卸载毫秒（缺省 600000 = 10min；0 = 常驻；负值 clamp 0）。 */
    idleUnloadMs: number;
  };
  /** provider 校验失败说明（云端缺 apiKey / 非法 provider）；caller 负责日志；无错 undefined。 */
  configError?: string;
}

/**
 * 场景块治理设置（DS-SCENE-GOV-001，Task GOV-1）。
 * 铁律：enabled 缺省 false = 生产行为零变化；仅 yaml 显式开启后治理链路才介入。
 */
export interface SceneGovernanceConfig {
  /** 总开关（缺省 false = 逐位现状）。 */
  enabled: boolean;
  /** 块体超限阈值（码点数，非字节）。缺省 8000；clamp [500, 100000]。 */
  maxBlockChars: number;
  /** 蒸馏 LLM 调用超时毫秒。缺省 60000；负值 clamp 0。 */
  distillTimeoutMs: number;
  /** 蒸馏失败兜底硬截断上限（码点）。缺省 20000；clamp 下限 = maxBlockChars（传入更小值抬到 maxBlockChars）。 */
  hardCapChars: number;
}

/** G 记忆图（l1_links）设置 — 写入时建边开关。 */
export interface MemoryLinksConfig {
  /** 在 dedup 决策后为 L1 建边（merge→similar / update→evolve / conflict→conflict）。默认 true。 */
  enabled: boolean;
  /**
   * S1（T9 裁决待办收口）：similar 边最低相似度门槛（真 cosine，score=1-distance）。
   * 低于此值的 "similar" 关系是假关系，宁缺毋滥不建边。默认 0.3（原
   * MIN_SIMILAR_STRENGTH 硬编码值，缺省行为逐位不变）；越界 clamp [0,1]；
   * 非法值（非有限数）拒绝该值回退默认。
   */
  minSimilarity: number;
}

/**
 * 核心记忆块（moodLine / anchorDiscovery / selfIdentity / soulRender / soulMaintenance）。
 * 2026-11-07（task-20）：写入口信任边界整组退役 —— writeEnabled / allowedSlots /
 * maxContentLength 三键与其校验器（core/core-memory/guard.ts）一并删除，原因是零消费方：
 * 写路由已删，core_memory 槽现无任何进程内写者，读面（/v3/core-memory/read）不受影响。
 */
export interface MemoryCoreMemoryConfig {
  /**
   * GROW（价值锚自生长）：调度器挂钩的开关（缺省 true=逐位现状）。
   * 2026-11-07：anchor-growth 模块删除后，护栏子树（证据阈值/单轮配额/总量/配额口径/节奏/
   * 人格/身份维持/相似合并/品格/描述刷新等）全仓已无读取方（唯一读点是 scheduler 的 .enabled），
   * 已整体删除。
   */
  anchorDiscovery: {
    enabled: boolean;
  };
  /**
   * S-FEEL-1（M1/DS-SOUL-EVOLUTION-001 §1.4）：近期情绪基调行。enabled 缺省 false=逐位现状；
   * 红线 R-A：mood 不参与召回排序/加权（情绪不得喂自身回路）。窗口/样本数/阈值 clamp 防配置手滑。
   */
  moodLine: {
    enabled: boolean;
    windowHours: number;
    maxSamples: number;
    minSamples: number;
    posThreshold: number;
    negThreshold: number;
    halfLifeHours: number;
  };
  /**
   * DS-SOUL-MEMORY-002 P1：agent 自我层双视角（enabled 缺省 false=逐位现状，
   * 含 LLM prompt 行为）。maxPerPass clamp 1..10。
   */
  selfIdentity: {
    enabled: boolean;
    maxPerPass: number;
  };
  /** 灵魂注入面配置（soulRender）——2026-11-07 task-12 收口后只剩三处仍有行为消费者：
   *  ① 身份叙事化门与两槽预算（/v3/core-memory/read format=narrative 的渲染预算）；
   *  ② soul_introspect 只读自省面参数；
   *  ③ 承诺确定性证据迁移门（l1-extractor 的抽取管线）。
   *  其余各段预算、快照落账、按轮次槽位、锚选取与打分配置、跨段去重门、能力清单与
   *  承诺块渲染门，均随人格渲染退役一并删除（零读取方）。 */
  soulRender: {
    /** 身份两槽渲染预算（chars 粗粒度近似；clamp 100..2000）；与 budgetIdentityChars 相加
     *  构成叙事段的合并预算（叙事替代两行）。 */
    budgetSelfChars: number;
    /** 身份段渲染预算（clamp 100..2000）。 */
    budgetIdentityChars: number;
    /** #67（R3 身份叙事层）：/v3/core-memory/read 的 format=narrative 叙事化门。 */
    identityNarrative: { enabled: boolean };
    /** #36（R5）：soul_introspect 只读自省面参数——快照取尾条数（1..200 缺省 20）与
     *  孤儿锚证据窗小时数（1..2160 缺省 168=7d）；端点 body 可逐次覆盖。 */
    introspect: { snapshotLimit: number; evidenceWindowHours: number };
    /** #41（ADR0003-P3 实施票 C，D8 证据门）：promise 确定性证据迁移总开关——缺省
     *  false=逐位现状；显式 true 才开启（l1-extractor → soul-promise-evidence）。 */
    promiseEvidence: { enabled: boolean };
  };

  /** 自维护人格层（2026-11-05）：缺省 enabled=false=逐位现状；开启后以 <soul-persona>
   *  段注入，且后台整合按判据自动维护（只增不减、账本可回滚）。 */
  soulMaintenance: SoulMaintenanceConfig;
}

/** task-73（core wiki 薄转发）团队归属校验档位。 */
export type WikiTeamVerifyMode = "off" | "warn" | "enforce";

/**
 * task-73：core 侧 wiki 薄转发配置（yaml memory.wiki.*）。
 *
 * 缺省 enabled=true —— 端点由插件按需调用，core 侧不主动出网；关掉后两个端点
 * 一律 403 WIKI_FORWARDING_DISABLED（不是静默空结果）。
 * 证据：8421 的 /list 按 caller 自称 team_id 过滤、/search 完全不校验 team
 * （MemoryKnowledge/src/routes/wiki.ts:244/:712-725）⇒ 团队归属必须在 core 判，
 * 那么 team 白名单只能来自 metadata（meta_teams / meta_team_members），不能信请求头。
 */
export interface WikiForwardConfig {
  /** 总开关（缺省 true）。 */
  enabled: boolean;
  /** MemoryKnowledge 基址（缺省 http://127.0.0.1:8421；env TDB_WIKI_BASE_URL 覆盖）。 */
  baseUrl: string;
  /** 8421 的 service_id 头（现网恒 default；env TDB_WIKI_SERVICE_ID 覆盖）。 */
  serviceId: string;
  /** 整个请求的总超时（缺省 2500ms，clamp 100..10000；env TDB_WIKI_TIMEOUT_MS 覆盖）。 */
  timeoutMs: number;
  /** 单个 wiki 的子超时（缺省 2000ms，clamp 100..10000）。 */
  perWikiTimeoutMs: number;
  /** 每个 wiki 取多少条（缺省 4，clamp 1..20）。 */
  perWikiLimit: number;
  /** 合并后返回多少条（缺省 6，clamp 1..20）。 */
  topK: number;
  /** absScore 下限（缺省 0.02，与 proxy wiki-recall-injector.ts:36 同刻度；clamp 0..10）。 */
  minScore: number;
  /** 一次检索最多并发打多少个 wiki（缺省 8，clamp 1..16）。 */
  maxWikis: number;
  /** 并发度（缺省 4，clamp 1..8）。 */
  concurrency: number;
  /** 团队归属校验档位（缺省 enforce；env TDB_WIKI_TEAM_VERIFY 覆盖）。 */
  teamVerify: WikiTeamVerifyMode;
}

/** J 重构式回忆 · 图邻居扩展设置（宁缺毋滥：仅并入 top 种子之邻）。 */
export interface MemoryNeighborExpandConfig {
  /** 默认 false（宁缺毋滥，显式开启才扩）。 */
  enabled: boolean;
  /** 邻居扩展最大跳数（默认 1）。 */
  maxHop: number;
  /** 单次查询最多并入多少个邻居（默认 3）。 */
  maxAdd: number;
}

/** P4b 受控正文演化（GROW-EVO §4.4）设置。config-first：enabled 缺省 false = 逐位现状。 */
export interface MemoryEvolutionConfig {
  /** 总开关（默认 false——全系统唯一允许改写已固化正文的路径，必须显式开启）。 */
  enabled: boolean;
  /** 单轮最多重写多少对（LLM 成本护栏，缺省 3）。 */
  maxRewrites: number;
  /** 进程内节流毫秒（缺省 3600000 = 1 小时；重启归零多做一次幂等扫描，无害）。 */
  intervalMs: number;
}

/** H+I 生命周期 worker（巩固/遗忘）设置。结构复用各 worker 的 config 形状（宽松解析，worker 内再校验）。 */
export interface MemoryLifecycleConfig {
  /** 总开关（默认 true）。 */
  enabled: boolean;
  /** 调度间隔毫秒（默认 600000 = 10 分钟）。 */
  intervalMs: number;
  /**
   * P2-T14（H-B2）：租户隔离 filter——巩固/遗忘只处理该租户的 L1 行。
   * 缺省 undefined = 不传 = 兼容单机（处理全量）；多租户部署应显式配置。
   * （部署级保险：读侧收窄；数据级保险是 grouping 的组内租户一致性校验。）
   */
  filter?: { teamId?: string; userId?: string; agentId?: string; taskId?: string };
  /** H 巩固（默认 enabled）。persist：把持续态写回 L1。 */
  embedBackfill: {
    enabled: boolean;
    intervalMinutes: number;
    batchLimit: number;
  };
  consolidation: {
    enabled: boolean;
    persist: boolean;
    minCount: number;
    minSpanDays: number;
    /**
     * P3-T17（H1，拍板④）：subject 归组策略门。默认 "llm"——dedup LLM 顺带抽取的
     * 语义 subject 优先，缺省词法兜底（存量无 subject 的记忆仍可词法归组）；
     * "lexical" = 纯词法前缀（修复前行为）。embedding 聚类登记为后续可选项。
     */
    subjectStrategy?: "llm" | "lexical";
    /**
     * B1（P6）属性键归组（config-first，缺省 enabled:false = 逐位现状：subject 整串相等）。
     * 开启后幂等键 = (entity, attribute) 归一：entity 从 work_object/coreRefs/实体词抽，
     * attribute 从谓词抽；无法归一时用 embedding 聚类兜底（cos ≥ minCos）。
     */
    attributeGrouping: {
      enabled: boolean;
      /** embedding 聚类兜底阈值（缺省 0.82；clamp 0.5..1）。 */
      minCos: number;
      /**
       * B1 修正（2026-11-02）：每次巩固最多补嵌多少条"库里没有向量"的池内记录（缺省 64；clamp 0..10000）。
       * 生产实证：1903 条进池、逐条重嵌 → 88 次 429/分钟、lifecycle tick 10 分钟不结束；
       * 现已先复用 l1_vec 已入库向量，仅对真正缺失的做有上限补齐，超上限的单条成组（不丢证据）。
       */
      maxPoolEmbeds: number;
    };
  };
  /** I 遗忘（默认 enabled）。宁漏勿多：仅 observed 自动归档。 */
  forgetting: {
    enabled: boolean;
    /** 时间衰减 λ（每天）。 */
    lambda: number;
    /** GROW-EVO P3（§3.1）：闪光灯调制 k（缺省 0；clamp [0, 0.9]） */
    arousalRetention: number;
    /** 低于该分且超期才归档。 */
    lowThreshold: number;
    /** 至少经过多少天才可归档。 */
    minAgeDays: number;
    /** P2（F14）：refs 遗忘保护——coreRefs/personRefs/identityRefs 命中仍有效锚或现行身份事实的记录不进归档候选（缺省 false=逐位现状）。 */
    refProtection: boolean;
    /**
     * 2026-11-04（ADR-0025 决定 13）：importance retention 乘子 k（缺省 0.2，clamp [0,0.5]）。
     * scoreFor 按 factor=clamp(1+k·(imp−5.5)/4.5, 1−k, 1+k) 缩放 decay 项；k=0 = 逐位回到旧打分（回滚杆）。
     * 未评分（NULL）恒中性 factor=1。
     */
    importanceRetention?: number;
    /**
     * 2026-12-07：取用强度（ACT-R 激活）总开关（缺省 true）。false = 激活因子恒 1 = 逐位回到改动前打分。
     */
    activationEnabled?: boolean;
    /** 激活增益上界（缺省 3；clamp [0,10]）：factor = 1 + gain × reuse/(1+reuse) ∈ [1, 1+gain]。 */
    activationGain?: number;
    /** 激活半衰期（天，缺省 90；clamp [1,3650]）：一次取用的权重每过半衰期减半。 */
    activationHalfLifeDays?: number;
    /** D-4（2026-09-22 拍板）：周期性事实遗忘保护（缺省 false = 逐位现状）。 */
    recurrenceProtection: boolean;
  };
  /** P3-F13：反思触发（Generative Agents 对标；enabled 缺省 false=逐位现状）。
   *  2026-11-07（T1）：反思产提案的三组桥接门（身份提案/承诺提案/相似门与自动采纳门）已随提案制删除。 */
  reflection: {
    enabled: boolean;
    rRef: number;
  };
}

/** Embedding service configuration for vector search. */
export interface EmbeddingConfig {
  /** User-facing default is true in schema, but provider="none" still disables embedding effectively. */
  enabled: boolean;
  /** Embedding provider: default "none" disables vector search; other values (e.g. "openai", "deepseek") are treated as OpenAI-compatible remote providers. */
  provider: string;
  /** API Base URL (required for remote provider). */
  baseUrl: string;
  /** API Key (required for remote provider). */
  apiKey: string;
  /** Model name (required for remote provider). */
  model: string;
  /** Vector dimensions (required for remote provider, must match model). */
  dimensions: number;
  /**
   * Whether to send the `dimensions` field in the embeddings request body.
   * Default true (compatible with OpenAI text-embedding-3-* Matryoshka models).
   * Set to false for self-hosted / OSS models that reject unknown `dimensions`
   * (e.g. BGE-M3, which returns HTTP 400 "does not support matryoshka representation").
   */
  sendDimensions: boolean;
  /** Top-K candidates to recall during conflict detection (default: 5) */
  conflictRecallTopK: number;
  /** Max input text length in characters before truncation (default: 5000). Texts exceeding this limit are truncated with a warning. */
  maxInputChars: number;
  /** Timeout per embedding API call in milliseconds (default: 10000). */
  timeoutMs: number;
  /**
   * F3（2026-11-02）单批最多几条文本（缺省 256 = 逐位现状）。provider 有输入条数上限
   * （生产 ark 端点上限 10）时必须下调，否则整批 400 → 调用方降级 FTS，预筛恒空转。
   * clamp 1..2048。
   */
  maxBatchSize: number;
  /**
   * 2026-11-03 发车节流：两次 embedding 请求之间的最小间隔（ms）。缺省 0 = 不节流（逐位现状）。
   * 生产 Ark 端点撞限后的惩罚窗 ≥30–60s，限流账号灌库/召回需要主动降速。
   */
  paceMinIntervalMs: number;
  /**
   * 2026-11-03 发车节流：60s 窗口内字符预算。缺省 0 = 不限（逐位现状）。
   * 实测 1.9M chars/min 稳、4.4M chars/min 必 429，生产可按账号额度设 1.2M。
   */
  charsPerMinute: number;
  /** Override timeoutMs for recall-path embedding calls (user-facing, should be shorter). Falls back to timeoutMs. */
  recallTimeoutMs?: number;
  /** Override timeoutMs for capture-path embedding calls (background L1 dedup, can be longer). Falls back to timeoutMs. */
  captureTimeoutMs?: number;
  /** Internal-only local model cache directory, not exposed in plugin schema. */
  modelCacheDir?: string;
  /** If set, contains an error message about invalid remote config (embedding is disabled) */
  configError?: string;
}

/** Daily cleaner settings for local JSONL data (L0/L1). */
export interface MemoryCleanupConfig {
  /** TTL switch from capture.l0l1RetentionDays. Undefined means disabled. */
  retentionDays?: number;

  /** Whether cleanup is enabled. True only when retentionDays is a valid positive number. */
  enabled: boolean;
  /** Daily execution time in HH:mm format (default: 03:00). */
  cleanTime: string;
}

/** BM25 sparse vector encoding configuration (local @tencentdb-agent-memory/tcvdb-text). */
export interface BM25Config {
  /** Whether BM25 sparse encoding is enabled (default: true) */
  enabled: boolean;
  /** Language for BM25 pre-trained params: "zh" or "en" (default: "zh") */
  language: "zh" | "en";
}

/**
 * TCVDB 后端已在 DSH-only 构建中整组退场（docs/adr/0021）：
 * 不再有 "tcvdb" 配置块，读到 storeBackend: "tcvdb" 会在解析期直接抛错。
 */

/** Storage backend type (DSH-only: TCVDB retired, see docs/adr/0021). */
export type StoreBackend = "sqlite";

/**
 * `report.*` 配置组已删除（2026-11-07）。
 *
 * 证据：`initReporter()` 全仓库零调用点（定义见 core/report/reporter.ts:19），
 * 因此 `report.enabled` / `report.type` 解析出来后永远到不了消费点，reporter
 * 单例始终未初始化、`report()` 恒为 no-op。删除配置组与「不接线」行为等价；
 * 若将来要恢复上报，先接 `initReporter()` 再接配置，不要先把键加回来。
 */

/**
 * Standalone LLM configuration — when set, TDAI uses direct API calls
 * instead of the host's built-in LLM runner (e.g. OpenClaw's runEmbeddedPiAgent).
 *
 * This allows using a different (often cheaper/faster) model for memory
 * extraction while the main agent uses a premium model.
 *
 * Leave undefined (default) to use the host's native LLM mechanism.
 */
export interface StandaloneLLMOverrideConfig {
  /** Enable standalone LLM mode (default: false). When false, uses host LLM. */
  enabled: boolean;
  /** OpenAI-compatible API base URL (e.g. "https://api.openai.com/v1"). */
  baseUrl: string;
  /** API key for authentication. */
  apiKey: string;
  /** Model name (e.g. "gpt-4o", "deepseek-v3", "claude-sonnet-4-6"). */
  model: string;
  /** Max output tokens (default: 4096). */
  maxTokens: number;
  /** Request timeout in milliseconds (default: 120000). */
  timeoutMs: number;
  /** 多提供商兼容（T2）：max_tokens 上限（按模型声明，缺省 131072=Ark 上限）。 */
  maxTokensLimit?: number;
  /**
   * LLM 访问模式：唯一取值 "openai"（直连 OpenAI 兼容服务）。
   * 原 "proxy"（走 context_proxy + memory 系统用户 key）随 MemoryProxy 退场下线（ADR-0020），
   * 类型面已收窄，任何残留的 provider: "proxy" 配置在启动期即报错（gateway/llm-resolver.ts）。
   */
  provider?: "openai";
  /**
   * 是否用流式请求(streamText)调用上游。默认 false(generateText 非流式)。
   * 个别 OpenAI 兼容上游只接受流式请求时置 true。
   *
   * ⚠️ 仅在 standalone LLM 路径生效(即 llm.enabled=true 时,memory 用自带的
   * StandaloneLLMRunner 调用上游);未启用 standalone 时走 OpenClaw host runner,
   * 该开关被忽略。也不会把增量 token 透传给调用方,只是"以流式协议请求上游后
   * 等待完整文本",给只接受流式的兼容后端做兼容层用。
   */
  stream?: boolean;
}

/** T5（用户 2026-09-22 拍板定案）：召回/灵魂注入日志旋钮（缺省 enabled=false=逐位现状）。 */
export interface RecallJournalConfig {
  enabled: boolean;
  rotationSizeMB: number;
  maxFiles: number;
}

/**
 * #134 写面策略（W1 事实键双写 / W2 写时双时态 supersession）。
 *
 * 缺省 = **生产最优档**（用户 2026-10-31 20:06 拍板：缺省不是「最保守档」）：
 *  - supersession **开**：long-session-bench 三臂重放实测正收益（当前命中 100% vs 33.3%、
 *    旧值注入 0% vs 100%、重复值 1.0 vs 7.67），三臂读数见 docs/long-session-bench.md §6；
 *  - factKey **关**：#149 LME90 A vs B 实测 −2.2pp，等 #168 长会话读数再议；
 *  - factRows **关**：#146 事实行粒度无正收益读数，显式关（不开半成品）。
 * 与代码缺省 DEFAULT_WRITE_POLICY（core/record/write-policy.ts）必须同档。
 */
export interface WriteConfig {
  factKey: {
    enabled: boolean;
    /**
     * #137：「键形态」。
     * - "replace" = W1 旧形态：原文 + 事实拼成**同一条** embedding 键（#147 实测键替换无净收益，
     *   且稀释「同实体不同时间」判别信号 → knowledge-update/temporal 掉点）；
     * - "channel" = 本票形态：原文主索引**逐位不动**，事实短语单独 embed 成平行通道向量。
     */
    mode: "replace" | "channel";
    separator: string;
    maxFactChars: number;
    /** 事实通道最多拼几条短语（缺省 5；clamp 1..12）。 */
    maxFacts: number;
    /** 三元组展开成短语一起进键（缺省 false）。 */
    includeTriples: boolean;
    /** 只对这些 type 建事实通道（空数组 = 全类型；例 ["work_fact"]）。 */
    onlyForTypes: string[];
  };
  supersession: {
    enabled: boolean;
    /**
     * #136 属性契约：多值/模态内容不失效（缺省 true = 修复开启）。false = #136 前逐位行为。
     */
    cardinalityGate: boolean;
    /** 内容级无线索时的缺省基数（缺省 "single" 保覆盖）。 */
    cardinalityDefault: "single" | "multi";
  };
  /**
   * #146（失效粒度降到「一条事实一行」）：开启后写侧把三元组逐条落事实行，
   * 整行失效/归档被跳过（改由 invalidateL1ByFactKey 精确失效单条事实）。
   * enabled 缺省 false = 整行粒度逐位现状；maxFacts 未配则写侧回落 factKey.maxFacts。
   */
  factRows?: WriteFactRowsConfig;
}

/**
 * #红队②（task-60）：数据面归属校验（yaml `memory.auth`）。
 * 三项全部缺省关 = 逐位沿用今天的「服务级信任」（Bearer 通过即认任意 user_id）。
 * 语义解释与判定在 gateway/auth-binding.ts（纯函数，单源）。
 */
export interface MemoryAuthConfig {
  /** 要求 /v3 数据面 x-tdai-user-key 与请求声明的 user_id 一致（缺省 false）。 */
  requireUserBinding: boolean;
  /** 写侧未知主体（entity 表查无）处理档：off / warn / reject（缺省 off）。 */
  unknownPrincipalPolicy: "off" | "warn" | "reject";
  /** 允许 admin 显式旁路（system_admin + x-tdai-admin-bypass 双条件；缺省 false）。 */
  adminBypassEnabled: boolean;
  /**
   * task-68：`/v3` 数据面「team 属不属于本调用方」三档。
   * off（缺省，逐位现状）/ warn（只记日志与计数）/ enforce（403 TEAM_NOT_OWNED）。
   * 判定纯函数在 gateway/team-ownership.ts（单源）。
   */
  requireTeamOwnership: "off" | "warn" | "enforce";
  /** 归属校验白名单：命中的 team_id 不查询、直接放行（历史脏 team 逃生口）。缺省空。 */
  teamOwnershipWhitelist: string[];
}

/** Fully resolved plugin configuration (v3). */
export interface MemoryTdaiConfig {
  /** Global prompt family; group-level promptMode can override it. */
  promptMode: MemoryPromptMode;
  capture: CaptureConfig;
  extraction: ExtractionConfig;
  /** #134：写面策略（缺省全关=逐位现状）。 */
  write: WriteConfig;
  persona: PersonaConfig;
  pipeline: PipelineTriggerConfig;
  recall: RecallConfig;
  /** T5（2026-09-22 拍板）：召回/灵魂注入日志（缺省关闭=逐位现状）。 */
  recallJournal?: RecallJournalConfig;
  embedding: EmbeddingConfig;
  /** Storage backend. Only "sqlite" exists in the DSH-only build (docs/adr/0021). */
  storeBackend: StoreBackend;
  /** BM25 sparse vector encoding (local @tencentdb-agent-memory/tcvdb-text) */
  bm25: BM25Config;
  /** Local JSONL cleanup settings */
  memoryCleanup: MemoryCleanupConfig;
  /**
   * Standalone LLM override — when enabled, TDAI bypasses the host's LLM
   * (e.g. OpenClaw's runEmbeddedPiAgent) and uses direct OpenAI-compatible
   * API calls for L1/L2/L3 extraction.
   *
   * Default: disabled (uses host LLM).
   */
  llm: StandaloneLLMOverrideConfig;
  /** G 记忆图开关（默认 enabled=true）。 */
  links: MemoryLinksConfig;
  /** K 核心记忆写入口信任边界（默认白名单 identity/core_value/strict_rule，长度 2000）。 */
  coreMemory: MemoryCoreMemoryConfig;
  /** H+I 生命周期（巩固/遗忘）配置（config-first：yaml 值真实生效）。 */
  lifecycle: MemoryLifecycleConfig;
  /** P4b 受控正文演化（GROW-EVO §4.4；enabled 缺省 false = 逐位现状）。 */
  evolution: MemoryEvolutionConfig;
  /** J 图邻居扩展（memory.search.neighborExpand）。 */
  search: {
    neighborExpand: MemoryNeighborExpandConfig;
  };
  /** 场景块治理（DS-SCENE-GOV-001；enabled 缺省 false = 生产行为零变化）。 */
  sceneGovernance: SceneGovernanceConfig;
  /** task-73：/v3/wiki/{list,search} 薄转发配置（发现面直连 MemoryKnowledge 8421，
   *  检索面按 absScore 合并）。缺省 enabled=true，不主动出网。 */
  wiki: WikiForwardConfig;
  /** D-3（2026-09-21）：敏感性标注门（extractionEnabled 缺省 false = 逐位现状）。 */
  sensitivity: {
    extractionEnabled: boolean;
  };
  /** P1-T7（2026-10-13，worthiness importance）：写入面 gate——缺省 false =
   *  抽取 prompt 字节不变（LLM 不产出 importance 字段），逐位现状（D-3 镜像）。 */
  worthiness: {
    extractionEnabled: boolean;
  };
  /** #28（R5 统一抽取扩展门，2026-10-16）：L1 抽取 seam 扩展（state rollup/#27 promise/
   *  #5 importance）共用单 gate——缺省 false=prompt 字节逐位不变+扩展全跳过
   *  （worthiness/D-3 先例镜像；语义一处实现，#33 ADR 配置组登记项）。 */
  extractionExtensions: {
    enabled: boolean;
  };
  /** #红队②（task-60）：数据面归属校验（缺省三项全关 = 逐位现状）。 */
  auth: MemoryAuthConfig;
  /**
   * Optional Skill module config. Pass-through to `resolveSkillConfig()` at
   * the host wiring layer; defaults are applied there. When absent, the
   * Skill module is not constructed (host-side gate). Shape: SkillConfigInput.
   */
  skill?: import("./core/skill/types.js").SkillConfigInput;
}

// ============================
// Parser
// ============================

/**
 * Parse plugin config from raw user input.
 * All fields have sensible defaults — minimal config is just {}.
 */
export function parseConfig(raw: Record<string, unknown> | undefined): MemoryTdaiConfig {
  const c = raw ?? {};
  /**
   * R-A1：memory.recall 结构信号开关解析（沿 C1 coreRefBoost 的 clamp 模式）。
   * 缺省/非有限数 → 默认值；负值 clamp 0（0 = 通道完全退出，不在启动路径抛异常）；
   * max 上界可选（inferredPenalty 上界 1，防 (1-penalty) < 0 翻转排序语义）。
   */
  const recallSignalBoost = (group: Record<string, unknown>, key: string, def: number, max?: number): number => {
    const v = num(group, key);
    if (v === undefined || !Number.isFinite(v)) return def;
    const clamped = Math.max(v, 0);
    return max !== undefined ? Math.min(clamped, max) : clamped;
  };

  // --- Prompt mode (L1-L3) ---
  const promptsGroup = obj(c, "prompts");
  const globalPromptMode = normalizePromptMode(str(c, "promptMode") ?? str(promptsGroup, "mode"));

  // --- Capture (L0) ---
  const captureGroup = obj(c, "capture");

  // --- Retention days validation (from capture.l0l1RetentionDays) ---
  const rawRetentionDays = num(captureGroup, "l0l1RetentionDays") ?? 0;
  const allowAggressiveCleanup = bool(captureGroup, "allowAggressiveCleanup") ?? false;

  let retentionDays: number | undefined;
  if (rawRetentionDays <= 0) {
    retentionDays = undefined;
  } else if (rawRetentionDays >= 3) {
    retentionDays = rawRetentionDays;
  } else if (allowAggressiveCleanup) {
    retentionDays = rawRetentionDays;
  } else {
    retentionDays = undefined;
  }

  // --- Extraction (L1) ---
  const extractionGroup = obj(c, "extraction");

  // --- Persona (L2/L3) ---
  const personaGroup = obj(c, "persona");

  // --- Pipeline ---
  const pipelineGroup = obj(c, "pipeline");

  // --- Recall ---
  const recallGroup = obj(c, "recall");
  const recallJournalGroup = obj(c, "recallJournal");

  // --- Embedding ---
  const embeddingGroup = obj(c, "embedding");
  let embeddingConfigError: string | undefined;

  // Embedding config: determine provider based on user input and apiKey availability
  const embeddingApiKey = str(embeddingGroup, "apiKey") ?? "";
  const embeddingBaseUrl = str(embeddingGroup, "baseUrl") ?? "";
  const embeddingProviderRaw = str(embeddingGroup, "provider") ?? "none";
  const embeddingModelRaw = str(embeddingGroup, "model") ?? "";
  const embeddingDimensionsRaw = num(embeddingGroup, "dimensions");

  // provider="none" → embedding disabled (default for zero-config users)
  // provider="local" → no longer exposed to users; treated as disabled at entry level
  // provider="qclaw" → 已下线（MemoryProxy 退出链路）：恒 disabled + 明确 configError
  // Any other value → remote mode (requires apiKey, baseUrl, model, dimensions)
  let embeddingProvider: string;
  let embeddingEnabled = bool(embeddingGroup, "enabled") ?? true;

  if (embeddingProviderRaw === "none") {
    // Explicitly disabled (default): no embedding, no vector search
    embeddingProvider = "none";
    embeddingEnabled = false;
  } else if (embeddingProviderRaw === "local") {
    // Local embedding is not exposed to users; treat as disabled at entry level.
    // Internal LocalEmbeddingService code is preserved but not reachable from config.
    embeddingProvider = "none";
    embeddingEnabled = false;
    embeddingConfigError =
      "Local embedding provider is not available in user config. " +
      "Please configure a remote embedding provider (e.g. openai, deepseek). Embedding has been disabled.";
  } else if (embeddingProviderRaw === "qclaw") {
    // DSH 特化（2026-11-01）：qclaw 是 MemoryProxy 的本地转发 provider，随代理层整体下线。
    // 保留分支只为了给老配置一条明确报错，不再校验 proxyUrl（该键已无意义）。
    embeddingProvider = "none";
    embeddingEnabled = false;
    embeddingConfigError =
      "Embedding provider 'qclaw' has been removed (MemoryProxy retired, DSH-only build). " +
      "Please configure a remote embedding provider (e.g. openai, deepseek). Embedding has been disabled.";
  } else {
    // Remote mode — validate all required fields
    const missingFields: string[] = [];
    if (!embeddingApiKey) missingFields.push("apiKey");
    if (!embeddingBaseUrl) missingFields.push("baseUrl");
    if (!embeddingModelRaw) missingFields.push("model");
    if (embeddingDimensionsRaw == null || embeddingDimensionsRaw <= 0) missingFields.push("dimensions");

    if (missingFields.length > 0) {
      // Configuration error: disable embedding and log detailed error
      // This does NOT throw — the plugin continues running without vector search
      const errorMsg =
        `Remote embedding provider '${embeddingProviderRaw}' requires 'apiKey', 'baseUrl', 'model', and 'dimensions' to be set. ` +
        `Missing: ${missingFields.join(", ")}. Embedding has been disabled.`;
      // We store the error message so the caller (index.ts) can log it
      embeddingConfigError = errorMsg;
      embeddingEnabled = false;
      embeddingProvider = embeddingProviderRaw; // preserve original for error context
    } else {
      embeddingProvider = embeddingProviderRaw;
    }
  }

  // When provider="none", dimensions=0 signals VectorStore to skip vec0 table
  // creation entirely (deferred until a real embedding provider is configured).
  // This avoids creating vec0 tables with a placeholder dimension that would
  // mismatch if the user later enables a different-dimensional provider.
  const defaultDimensions = embeddingProvider === "none" ? 0 : (embeddingDimensionsRaw ?? 0);
  const defaultModel = embeddingProvider === "none" ? "" : embeddingModelRaw;

  const cleanTime = normalizeCleanTime(str(captureGroup, "cleanTime")) ?? "03:00";

  // --- BM25 (local @tencentdb-agent-memory/tcvdb-text encoder) ---
  const bm25Group = obj(c, "bm25");

  // --- Store backend ---
  // DSH-only: the "tcvdb" backend was retired (docs/adr/0021). Fail loud rather than
  // silently falling back to sqlite: a silent switch would leave an old deployment
  // reading an empty local database while looking healthy.
  const storeBackendRaw = str(c, "storeBackend") ?? "sqlite";
  if (storeBackendRaw !== "sqlite") {
    throw new Error(
      `[config] storeBackend "${storeBackendRaw}" has been retired in the DSH-only build ` +
        `(the TCVDB backend was removed). Set storeBackend: "sqlite" and migrate the data ` +
        `to the local SQLite store — see docs/adr/0021.`,
    );
  }
  const storeBackend: StoreBackend = "sqlite";

  const memoryCleanup: MemoryCleanupConfig = {
    retentionDays,
    enabled: retentionDays != null,
    cleanTime,
  };

  // --- G/H/I/J 真记忆生命周期 ---
  const linksGroup = obj(c, "links");
  const lifecycleGroup = obj(c, "lifecycle");
  const lifecycleConsolidationGroup = obj(lifecycleGroup, "consolidation");
  const lifecycleEmbedBackfillGroup = obj(lifecycleGroup, "embedBackfill");
  const lifecycleForgettingGroup = obj(lifecycleGroup, "forgetting");
  const searchGroup = obj(c, "search");
  const neighborExpandGroup = obj(searchGroup, "neighborExpand");

  const links: MemoryLinksConfig = {
    enabled: bool(linksGroup, "enabled") ?? true,
    // S1（T9 裁决待办收口）：similar 边最低相似度门槛。缺省 0.3（原 MIN_SIMILAR_STRENGTH）；
    // 数字越界 clamp [0,1]；非法值（非有限数，num() 已滤字符串/null）拒绝回退默认——
    // 与本文件其他数字项的 num() ?? default 惯例一致（可用性优先，不在启动路径抛异常）。
    minSimilarity: (() => {
      const raw = num(linksGroup, "minSimilarity");
      if (raw === undefined || !Number.isFinite(raw)) return 0.3;
      return Math.min(Math.max(raw, 0), 1);
    })(),
  };

  const coreMemoryGroup = obj(c, "coreMemory");
  // S8（2026-11-07）：价值锚整表已删除，种子配置（seedValues）随之退场。
  const coreMemory: MemoryCoreMemoryConfig = {
    // GROW（价值锚自生长）：只剩调度开关。2026-11-07：护栏子树随 anchor-growth 模块删除而
    // 失去全部读取方（全仓仅读 .enabled），解析段整体删除；yaml 同名段同步收缩。
    anchorDiscovery: {
      enabled: bool(obj(coreMemoryGroup, "anchorDiscovery"), "enabled") ?? true,
    },

    // DS-SOUL-MEMORY-002 P1：agent 自我层（enabled 缺省 false=逐位现状；yaml 值真实生效+clamp）。
    selfIdentity: (() => {
      const g = obj(coreMemoryGroup, "selfIdentity");
      const clamp = (key: string, dflt: number, lo: number, hi: number) => {
        const raw = num(g, key);
        if (raw === undefined || !Number.isFinite(raw)) return dflt;
        return Math.min(hi, Math.max(lo, Math.floor(raw)));
      };
      return {
        enabled: bool(g, "enabled") ?? false,
        maxPerPass: clamp("maxPerPass", 2, 1, 10),
      };
    })(),
    // S-FEEL-1（M1/DS-SOUL-EVOLUTION-001 §1.4）：近期情绪基调（enabled 缺省 false=逐位现状；
    // 红线 R-A：mood 不参与召回排序）。阈值 clamp 到 [-1,1] 合法域，窗口/样本数 clamp 防手滑。
    moodLine: (() => {
      const g = obj(coreMemoryGroup, "moodLine");
      const clampM = (key: string, dflt: number, lo: number, hi: number) => {
        const raw = num(g, key);
        if (raw === undefined || !Number.isFinite(raw)) return dflt;
        return Math.min(hi, Math.max(lo, raw));
      };
      return {
        enabled: bool(g, "enabled") ?? false,
        windowHours: clampM("windowHours", 72, 1, 24 * 30),
        maxSamples: Math.floor(clampM("maxSamples", 20, 1, 200)),
        minSamples: Math.floor(clampM("minSamples", 5, 1, 100)),
        posThreshold: clampM("posThreshold", 0.15, -1, 1),
        negThreshold: clampM("negThreshold", -0.15, -1, 1),
        halfLifeHours: clampM("halfLifeHours", 48, 0.5, 24 * 30),
      };
    })(),
    // 灵魂注入面解析（2026-11-07 task-12）：只保留仍有行为消费者的三项；其余死键已删。
    soulRender: (() => {
      const g = obj(coreMemoryGroup, "soulRender");
      const clamp = (key: string, dflt: number, lo: number, hi: number) => {
        const raw = num(g, key);
        if (raw === undefined || !Number.isFinite(raw)) return dflt;
        return Math.min(hi, Math.max(lo, Math.floor(raw)));
      };
      const gr = g as Record<string, unknown>;
      return {
        budgetSelfChars: clamp("budgetSelfChars", 600, 100, 2000),
        budgetIdentityChars: clamp("budgetIdentityChars", 900, 100, 2000),
        // #67（R3 身份叙事层）：身份叙事化门——缺省 false=逐位现状；显式 true 才开启
        //（非布尔值回退缺省：形状错不炸配置）。
        identityNarrative: {
          enabled: (gr["identityNarrative"] as Record<string, unknown> | undefined)?.["enabled"] === true,
        },
        // #36（R5）：soul_introspect 自省面参数（只读；快照条数 1..200 缺省 20，证据窗 1..2160h 缺省 168）。
        introspect: {
          snapshotLimit: (() => {
            const v = (gr["introspect"] as Record<string, unknown> | undefined)?.["snapshotLimit"];
            return typeof v === "number" && Number.isFinite(v) ? Math.max(1, Math.min(Math.floor(v), 200)) : 20;
          })(),
          evidenceWindowHours: (() => {
            const v = (gr["introspect"] as Record<string, unknown> | undefined)?.["evidenceWindowHours"];
            return typeof v === "number" && Number.isFinite(v) ? Math.max(1, Math.min(Math.floor(v), 2160)) : 168;
          })(),
        },
        // #41（ADR0003-P3 实施票 C，D8 证据门）：promise 证据迁移总开关——缺省 false=
        // 逐位现状；非布尔/形状错一律回退 false（宁缺毋滥）。
        promiseEvidence: {
          enabled: (gr["promiseEvidence"] as Record<string, unknown> | undefined)?.["enabled"] === true,
        },
      };
    })(),
    // 自维护人格层（2026-11-05）：人格维护恒开（总闸 soulMaintenance.enabled 已于 S9 删除）。
    // 本块只解析节拍/预算/阈值；形状错一律回退缺省（沿布尔门解析先例）。
    soulMaintenance: (() => {
      const g = obj(coreMemoryGroup, "soulMaintenance");
      const base = DEFAULT_SOUL_MAINTENANCE_CONFIG;
      const n = (key: string, dflt: number, lo: number, hi: number) => {
        const raw = num(g, key);
        return raw === undefined || !Number.isFinite(raw) ? dflt : Math.min(hi, Math.max(lo, raw));
      };
      const perLayer = (
        group: "budget" | "maxItems" | "maxItemChars",
        dflt: Record<SoulLayer, number>,
        lo: number,
        hi: number,
      ): Record<SoulLayer, number> => {
        const sub = obj(g, group);
        const out = { ...dflt };
        for (const layer of SOUL_LAYERS) {
          const raw = num(sub, layer);
          if (raw !== undefined && Number.isFinite(raw)) out[layer] = Math.min(hi, Math.max(lo, Math.floor(raw)));
        }
        return out;
      };
      const soul = resolveSoulConfig({
        updateIntervalHours: n("updateIntervalHours", base.updateIntervalHours, 1, 168),
        maxUpdatedPerCycle: n("maxUpdatedPerCycle", base.maxUpdatedPerCycle, 1, 20),
        alpha: n("alpha", base.alpha, 0, 0.5),
        windowDays: n("windowDays", base.windowDays, 1, 90),
        windowRewrites: n("windowRewrites", base.windowRewrites, 1, 10),
        degradeAfterDays: n("degradeAfterDays", base.degradeAfterDays, 1, 365),
        freezeAfterDays: n("freezeAfterDays", base.freezeAfterDays, 1, 730),
        degradeWeightFactor: n("degradeWeightFactor", base.degradeWeightFactor, 0.1, 1),
        freezeContradictions: n("freezeContradictions", base.freezeContradictions, 1, 10),
        mergeSimilarity: n("mergeSimilarity", base.mergeSimilarity, 0.5, 1),
        driftDegrade: n("driftDegrade", base.driftDegrade, 0.3, 1),
        driftFreeze: n("driftFreeze", base.driftFreeze, 0.1, 1),
        driftConsecutive: n("driftConsecutive", base.driftConsecutive, 1, 30),
        driftHistorySize: n("driftHistorySize", base.driftHistorySize, 1, 50),
        minEvidence: n("minEvidence", base.minEvidence, 1, 10),
        minEpisodeEvidence: n("minEpisodeEvidence", base.minEpisodeEvidence, 1, 10),
        episodeWindowDays: n("episodeWindowDays", base.episodeWindowDays, 1, 365),
        maxEpisodeMessages: n("maxEpisodeMessages", base.maxEpisodeMessages, 100, 200000),
        maxEpisodesPerRun: n("maxEpisodesPerRun", base.maxEpisodesPerRun, 1, 2000),
        maxEpisodesForPrompt: n("maxEpisodesForPrompt", base.maxEpisodesForPrompt, 1, 500),
        voiceFewShotPerItem: n("voiceFewShotPerItem", base.voiceFewShotPerItem, 1, 10),
        maxSoulEvidenceShare: n("maxSoulEvidenceShare", base.maxSoulEvidenceShare, 0, 1),
        verbatimMinChars: n("verbatimMinChars", base.verbatimMinChars, 4, 40),
        redlineMaxChars: n("redlineMaxChars", base.redlineMaxChars, 20, 400),
        // P5：慢心境半衰期 36–168h，默认 48h（恢复 ADR-0026/0027 的 48h 口径）。
        // 下限 36h 是最小的慢层（24h 时周一的事周三就查无此事）；上限 168h 是
        // 「再久就不是心境、是人格」的分界。旧实现抬到 72–168 未回写 ADR，此处收回。
        moodHalfLifeHours: n("moodHalfLifeHours", base.moodHalfLifeHours, 36, 168),
        moodDeviationThreshold: n("moodDeviationThreshold", base.moodDeviationThreshold, 0.01, 1),
        personName: str(g, "personName")?.trim() || base.personName,
        budget: perLayer("budget", base.budget, 0, 4000),
        maxItems: perLayer("maxItems", base.maxItems, 1, 64),
        maxItemChars: perLayer("maxItemChars", base.maxItemChars, 20, 1000),
      });
      // 不变式：freeze 阈值必须低于 degrade（drift.ts 先判 freeze，倒挂会让 degrade 永远不可达）。
      // 解析层直接夹到安全区，而不是让一份写反的 yaml 静默改掉状态机。
      if (soul.driftFreeze >= soul.driftDegrade) {
        soul.driftFreeze = Math.max(0.1, Number((soul.driftDegrade - 0.01).toFixed(4)));
      }
      return soul;
    })(),
  };

  const lifecycle: MemoryLifecycleConfig = {
    enabled: bool(lifecycleGroup, "enabled") ?? true,
    intervalMs: num(lifecycleGroup, "intervalMs") ?? 600_000,
    // P2-T14（H-B2）：租户 filter 显式解析（参照 links 的解析模式）。
    // 全部字段缺省 → undefined（不传 = 兼容单机），任一非空才生成对象。
    filter: (() => {
      const filterGroup = obj(lifecycleGroup, "filter");
      const parsed = {
        teamId: str(filterGroup, "teamId"),
        userId: str(filterGroup, "userId"),
        agentId: str(filterGroup, "agentId"),
        taskId: str(filterGroup, "taskId"),
      };
      return Object.values(parsed).some((v) => v !== undefined) ? parsed : undefined;
    })(),
    embedBackfill: {
      // EMBED-BACKFILL R2（09-27 根治）：向量缺口补偿器——生命周期产物（reflection/
      // consolidation/evolution 结构性不传 embedding）与主链 embed 失败遗留的
      // metadata-only 行周期补嵌。缺省开。
      enabled: bool(lifecycleEmbedBackfillGroup, "enabled") ?? true,
      intervalMinutes: num(lifecycleEmbedBackfillGroup, "intervalMinutes") ?? 30,
      batchLimit: num(lifecycleEmbedBackfillGroup, "batchLimit") ?? 50,
    },
    consolidation: {
      enabled: bool(lifecycleConsolidationGroup, "enabled") ?? true,
      persist: bool(lifecycleConsolidationGroup, "persist") ?? true,
      minCount: num(lifecycleConsolidationGroup, "minCount") ?? 3,
      minSpanDays: num(lifecycleConsolidationGroup, "minSpanDays") ?? 1,
      // P3-T17（H1，拍板④）：subject 归组策略门（默认 llm；非法值忽略走默认）。
      subjectStrategy: (() => {
        const v = str(lifecycleConsolidationGroup, "subjectStrategy");
        return v === "llm" || v === "lexical" ? v : undefined;
      })(),
      // B1（P6）属性键归组：缺省 false = 逐位现状（subject 整串相等）。
      attributeGrouping: (() => {
        const ag = obj(lifecycleConsolidationGroup, "attributeGrouping");
        const minRaw = num(ag, "minCos");
        return {
          enabled: bool(ag, "enabled") ?? false,
          minCos: Math.min(1, Math.max(0.5, minRaw ?? 0.82)),
          maxPoolEmbeds: Math.min(10000, Math.max(0, Math.floor(num(ag, "maxPoolEmbeds") ?? 64))),
        };
      })(),
    },
    forgetting: {
      enabled: bool(lifecycleForgettingGroup, "enabled") ?? true,
      lambda: num(lifecycleForgettingGroup, "lambda") ?? 0.01,
      arousalRetention: Math.min(0.9, Math.max(0, num(lifecycleForgettingGroup, "arousalRetention") ?? 0)),
      lowThreshold: num(lifecycleForgettingGroup, "lowThreshold") ?? 0.12,
      minAgeDays: num(lifecycleForgettingGroup, "minAgeDays") ?? 30,
      // P2（F14）：refs 遗忘保护开关（缺省 false=逐位现状）
      refProtection: bool(lifecycleForgettingGroup, "refProtection") ?? false,
      // 2026-11-04（ADR-0025 决定 13）：importance retention 乘子。非法值回退缺省，clamp [0,0.5]
      // （k>0.5 会让低重要度记录被过度惩罚）；k=0 = 回滚到旧打分。
      importanceRetention: Math.min(0.5, Math.max(0, num(lifecycleForgettingGroup, "importanceRetention") ?? 0.2)),
      // 2026-12-07：取用强度（ACT-R 激活）——recall_count / last_recalled_at 终于进遗忘打分。
      // 非法值回退缺省；gain clamp [0,10]（再大等于把分数顶满、掩盖 λ 的作用），半衰期 clamp [1,3650] 天。
      activationEnabled: bool(lifecycleForgettingGroup, "activationEnabled") ?? true,
      activationGain: Math.min(10, Math.max(0, num(lifecycleForgettingGroup, "activationGain") ?? 3)),
      activationHalfLifeDays: Math.min(3650, Math.max(1, num(lifecycleForgettingGroup, "activationHalfLifeDays") ?? 90)),
      recurrenceProtection: bool(lifecycleForgettingGroup, "recurrenceProtection") ?? false,
    },
    // P3-F13：反思触发（Generative Agents 对标；enabled 缺省 false=逐位现状）
    reflection: {
      enabled: bool(obj(lifecycleGroup, "reflection"), "enabled") ?? false,
      // F-EV12-4（REG-REMAINING-006 A-4）：下限 10→1——yaml rRef: 2（2.0≈3 条高显著）
      // 曾被旧下限 10 静默钳到 10（配置值与生效值背离）。significance [0,1] 刻度下 1~2 均为合法意图值。
      rRef: Math.min(100000, Math.max(1, Math.floor(num(obj(lifecycleGroup, "reflection"), "rRef") ?? 150))),
      // 2026-11-07（T1 提案/pending 通道清除）：身份提案桥接门 / 承诺提案桥接门 / 提案相似门
      // （含复现计票、源头限流、自动采纳门）整组解析器已删除——反思不再产提案、无相似门/自动采纳门；
      // 人格与承诺改由 core/soul worker 自维护（T2）。yaml 同名段同步删除，写回=死配置。
    },
  };

  // --- P4b 受控正文演化（GROW-EVO §4.4；config-first：enabled 缺省 false = 逐位现状） ---
  const evolutionGroup = obj(c, "evolution");
  const evolution: MemoryEvolutionConfig = {
    enabled: bool(evolutionGroup, "enabled") ?? false,
    maxRewrites: Math.min(20, Math.max(1, Math.floor(num(evolutionGroup, "maxRewrites") ?? 3))),
    intervalMs: Math.max(60_000, num(evolutionGroup, "intervalMs") ?? 3_600_000),
  };

  // task-73（core wiki 薄转发）：memory.wiki.* 解析 + clamp + 缺省。
  // 铁律与仓内其它段一致：解析永不抛（可用性优先），非法值 clamp 回缺省。
  const wiki: WikiForwardConfig = (() => {
    const g = obj(c, "wiki");
    const clamp = (key: string, dflt: number, lo: number, hi: number): number => {
      const raw = num(g, key);
      return raw === undefined || !Number.isFinite(raw) ? dflt : Math.min(hi, Math.max(lo, raw));
    };
    const rawMode = str(g, "teamVerify");
    const teamVerify: WikiTeamVerifyMode =
      rawMode === "off" || rawMode === "warn" || rawMode === "enforce" ? rawMode : "enforce";
    return {
      enabled: bool(g, "enabled") ?? true,
      baseUrl: (str(g, "baseUrl") ?? "http://127.0.0.1:8421").replace(/\/+$/, ""),
      serviceId: str(g, "serviceId") ?? "default",
      timeoutMs: clamp("timeoutMs", 2500, 100, 10_000),
      perWikiTimeoutMs: clamp("perWikiTimeoutMs", 2000, 100, 10_000),
      perWikiLimit: Math.floor(clamp("perWikiLimit", 4, 1, 20)),
      topK: Math.floor(clamp("topK", 6, 1, 20)),
      minScore: clamp("minScore", 0.02, 0, 10),
      maxWikis: Math.floor(clamp("maxWikis", 8, 1, 16)),
      concurrency: Math.floor(clamp("concurrency", 4, 1, 8)),
      teamVerify,
    };
  })();

  const search: MemoryTdaiConfig["search"] = {
    neighborExpand: {
      enabled: bool(neighborExpandGroup, "enabled") ?? false,
      maxHop: num(neighborExpandGroup, "maxHop") ?? 1,
      maxAdd: num(neighborExpandGroup, "maxAdd") ?? 3,
    },
  };

  // 场景块治理（DS-SCENE-GOV-001，Task GOV-1）：仿 conclusionLayer 的解析+clamp+默认模式。
  // 铁律：enabled 缺省 false = 生产行为零变化；仅 yaml 显式开启后治理链路才介入。
  const sceneGovernanceGroup = obj(c, "sceneGovernance");
  const sceneGovernance: SceneGovernanceConfig = (() => {
    const g = sceneGovernanceGroup;
    // clampRange：缺省/非有限数 → 默认值；区间外 clamp（可用性优先，不在启动路径抛异常）。
    const clampRange = (key: string, dflt: number, lo: number, hi: number): number => {
      const raw = num(g, key);
      if (raw === undefined || !Number.isFinite(raw)) return dflt;
      return Math.min(hi, Math.max(lo, raw));
    };
    const maxBlockChars = clampRange("maxBlockChars", 8000, 500, 100_000);
    return {
      enabled: bool(g, "enabled") ?? false,
      maxBlockChars,
      distillTimeoutMs: Math.max(0, num(g, "distillTimeoutMs") ?? 60_000),
      // 兜底硬截断上限不得低于蒸馏阈值：传入更小值抬到 maxBlockChars
      //（否则蒸馏产出恒"超限"进入兜底，语义自毁；负值同理被抬到下限）。
      hardCapChars: Math.max(maxBlockChars, num(g, "hardCapChars") ?? 20_000),
    };
  })();

  return {
    promptMode: globalPromptMode,
    capture: {
      // enabled 不再解析（2026-11-07）：无消费点，见 CaptureConfig 处墓碑注释。
      excludeAgents: strArray(captureGroup, "excludeAgents") ?? [],
      l0l1RetentionDays: retentionDays ?? 0,
      allowAggressiveCleanup,
    },
    extraction: {
      enabled: bool(extractionGroup, "enabled") ?? true,
      enableDedup: bool(extractionGroup, "enableDedup") ?? true,
      maxMemoriesPerSession: num(extractionGroup, "maxMemoriesPerSession") ?? 20,
      // task-81：会话隔离守卫范围（缺省 "session"；非法值回落缺省，不抛错）
      sessionScope: str(extractionGroup, "sessionScope") === "profile" ? "profile" : "session",
      // GROW-EVO P2（§2.2）：durative 效期提取开关（缺省 false = 逐位现状）
      durativeEnabled: bool(extractionGroup, "durativeEnabled") ?? false,
      // D-4：周期性事实提取块门（RECURRENCE_BLOCK；缺省 false = 逐位现状）
      recurrenceEnabled: bool(extractionGroup, "recurrenceEnabled") ?? false,
      model: optStr(extractionGroup, "model"),
      promptMode: normalizePromptMode(str(extractionGroup, "promptMode"), globalPromptMode),
      // 毒批超时（L1-OUTAGE-20261015）：缺省 300_000=逐位现状；clamp 60s..1h
      extractionTimeoutMs: Math.min(
        3_600_000,
        Math.max(60_000, num(extractionGroup, "extractionTimeoutMs") ?? 300_000),
      ),
      // #79 dedup 判重超时（config-first）：缺省 300_000=逐位现状；clamp 60s..1h（镜像 extractionTimeoutMs）
      dedupTimeoutMs: Math.min(3_600_000, Math.max(60_000, num(extractionGroup, "dedupTimeoutMs") ?? 300_000)),
      // task-83：抽取侧会话忽略闸。缺省 ["probe-","session-probe-"]（现网探针数据形态），
      // 显式 [] = 关（逐位回到 task-83 之前）；匹配=前缀+*通配，对 session_id/sessionKey 双生效
      ignoreSessionPatterns: strArray(extractionGroup, "ignoreSessionPatterns") ?? [...DEFAULT_IGNORE_SESSION_PATTERNS],
      // #46 毒批拆分+批次上限（config-first）：缺省关=逐位现状
      scenePoisonSplit: bool(extractionGroup, "scenePoisonSplit") ?? false,
      sceneBatchMaxChars: Math.max(0, num(extractionGroup, "sceneBatchMaxChars") ?? 0),
      // #137（W1 双通道）：多事实抽取块（缺省关 = prompt 字节不变；maxFacts clamp 1..12）
      // A3（P1）原子性上限：clamp 120..2000。
      // 2026-11-03 缺省 300 → 600，对齐 ADR 0023 的校准值（docs/ops/memory-metrics.md 实测
      // 300↔600 使 atomicityRate 81.5%→33.0%，不是噪声）。生产 config-override 本就显式写 600，
      // 故线上逐位不变；回滚 = 显式配 atomicMaxChars: 300（或删本行缺省改动）。
      atomicMaxChars: (() => {
        const raw = num(extractionGroup, "atomicMaxChars");
        return Math.min(2000, Math.max(120, raw ?? 600));
      })(),
      atomicityRewrite: bool(extractionGroup, "atomicityRewrite") ?? false,
      // A3（P2）写侧主语标注：缺省 false = 逐位现状。
      actorTagging: bool(extractionGroup, "actorTagging") ?? false,
      // B4 dedup 前置门槛：缺省**开**（用户 2026-11-21 指令：修好即开，不以「缺省关」表达未放量）。
      // 语义是「值不值得问 LLM」而非「丢不丢数据」：被门槛拦下的候选仍走 attachTopCandidates
      // 挂相似边，所以开启只省 LLM 调用，不会让近重复无痕消失。
      // 2026-11-03 minCos 缺省 0.9 → 0.82：0.9 落在"应合并对 0.8587~0.9918"与"硬负例 0.5670~0.8568"
      // 之间的高侧，只开 enabled 不配 minCos 会把真重复放过去（≠ 逐位现状，而是门恒空转）。
      // 0.82 与 DEFAULT_PREFILTER_MIN_COS（core/record/l1-dedup.ts:74）同值，单一事实源由
      // config-prefilter-mincos-parity.test.ts 断言（此处不 import 该模块：config 被面板等
      // 轻量运行时加载，不能把 store/sqlite 链拖进配置解析）。
      dedupPrefilter: (() => {
        const dg = obj(extractionGroup, "dedupPrefilter");
        const minRaw = num(dg, "minCos");
        return {
          enabled: bool(dg, "enabled") ?? true,
          minCos: Math.min(1, Math.max(0, minRaw ?? 0.82)),
        };
      })(),
      // r7a3 F1：批内近重复预筛。缺省**开**（修的是「同批近重复结构上永不判重」这个缺陷，
      // 不是可选项）；minCos 缺省 0.95，与 core/record/l1-dedup.ts 的
      // DEFAULT_INTRA_BATCH_SIM 同值，单一事实源由 config-intra-batch-parity.test.ts 钉住。
      intraBatch: (() => {
        const ig = obj(extractionGroup, "intraBatch");
        const minRaw = num(ig, "minCos");
        return {
          enabled: bool(ig, "enabled") ?? true,
          minCos: Math.min(1, Math.max(0, minRaw ?? 0.95)),
        };
      })(),
      facts: (() => {
        const fg = obj(extractionGroup, "facts");
        return {
          enabled: bool(fg, "enabled") ?? true,
          maxFacts: clampMaxFacts(num(fg, "maxFacts") ?? DEFAULT_MAX_FACTS),
          includeTriples: bool(fg, "includeTriples") ?? true,
        };
      })(),
    },
    // #134（写面策略）：缺省=**全开档**（supersession / factKey(channel) / factRows 全开；
    // 用户 2026-11-21 指令：修好即开，不以「缺省关」表达未放量）；separator 空串回落默认，maxFactChars clamp ≥0
    write: (() => {
      const writeGroup = obj(c, "write");
      const factKeyGroup = obj(writeGroup, "factKey");
      return {
        factKey: {
          // 缺省**开**（用户 2026-11-21 指令：所有设置打开，不以缺省关表达未放量）。
          // #149 的 −2.2pp 是 **replace 档**（把事实拼进主索引 embedding 键）的读数；
          // 缺省形态因此改为 channel（平行通道）——主索引逐位不动，事实走独立向量表，
          // 那条负读数在缺省档上不成立。要复现 −2.2pp 就显式写 mode: "replace"。
          enabled: bool(factKeyGroup, "enabled") ?? true,
          // #137：channel = 平行通道（缺省）；replace = W1 旧形态（显式才用）
          mode: str(factKeyGroup, "mode") === "replace" ? ("replace" as const) : ("channel" as const),
          // separator 保原样（不 trim）：" | " 的前后空格是键格式的一部分，与 bench 口径一致；
          // 空白串/null → 回落默认分隔符。
          separator: (() => {
            const raw = factKeyGroup["separator"];
            return typeof raw === "string" && raw.trim() ? raw : " | ";
          })(),
          maxFactChars: Math.max(0, num(factKeyGroup, "maxFactChars") ?? 240),
          maxFacts: clampMaxFacts(num(factKeyGroup, "maxFacts") ?? DEFAULT_MAX_FACTS),
          includeTriples: bool(factKeyGroup, "includeTriples") ?? true,
          onlyForTypes: strArray(factKeyGroup, "onlyForTypes") ?? [],
        },
        supersession: (() => {
          const ssGroup = obj(writeGroup, "supersession");
          // 缺省开 = 生产最优档（long-session-bench 三臂读数见 docs/long-session-bench.md §6：
          // B 臂 当前命中 100% / 旧值注入 0% / 重复值 1.0 vs A 臂 33.3% / 100% / 7.67）。
          // 回滚阀门 = 显式 enabled:false（回到「旧行归档/硬删」的旧行为）。
          // #136：cardinalityGate 缺省 true——多值/模态内容不失效，防止误删唯一旧值（拒答根因）。
          const defaultRaw = str(ssGroup, "cardinalityDefault");
          return {
            enabled: bool(ssGroup, "enabled") ?? true,
            cardinalityGate: bool(ssGroup, "cardinalityGate") ?? true,
            cardinalityDefault: defaultRaw === "multi" ? ("multi" as const) : ("single" as const),
          };
        })(),
        // #146（事实行粒度）：缺省**开**（用户 2026-11-21 指令）。有可用三元组时一条事实一行、
        // 事实级双时态（valid_end 落在 (实体,属性) 上而不是整行），无三元组时自动退回整行粒度
        // （l1-writer 的 [W2b-fact-rows] warn-once），所以开启对没有三元组的记忆是零行为变化。
        // maxFacts 未显式配置就不发（写侧 factRowOptionsOf 回落 factKey.maxFacts），
        // 显式给则走与 extraction.facts/factKey.maxFacts 同一套 clamp（0/负/非法 → 5，上界 12）。
        factRows: (() => {
          const frGroup = obj(writeGroup, "factRows");
          const maxRaw = num(frGroup, "maxFacts");
          return {
            enabled: bool(frGroup, "enabled") ?? true,
            maxFacts: maxRaw === undefined ? undefined : clampMaxFacts(maxRaw),
          };
        })(),
      };
    })(),
    persona: {
      triggerEveryN: num(personaGroup, "triggerEveryN") ?? 50,
      maxScenes: num(personaGroup, "maxScenes") ?? 15,
      backupCount: num(personaGroup, "backupCount") ?? 3,
      sceneBackupCount: num(personaGroup, "sceneBackupCount") ?? 10,
      model: optStr(personaGroup, "model"),
      promptMode: normalizePromptMode(str(personaGroup, "promptMode"), globalPromptMode),
      // R4：逐调用思考开关（缺省 undefined=端点默认；"none"=关深度思考）
      reasoningEffort: optStr(personaGroup, "reasoningEffort"),
      // A1（P5）L2 触发门：缺省 enabled:false = 逐位现状。
      l2Gate: (() => {
        const g = obj(personaGroup, "l2Gate");
        const pendingRaw = num(g, "minPendingL1");
        const intervalRaw = num(g, "minIntervalHours");
        const runsRaw = num(g, "maxRunsPerHour");
        const sessionsRaw = num(g, "maxSessionsPerRound");
        return {
          enabled: bool(g, "enabled") ?? false,
          minPendingL1: Math.min(1000, Math.max(1, Math.floor(pendingRaw ?? 30))),
          minIntervalHours: Math.min(168, Math.max(0.1, intervalRaw ?? 6)),
          // F2：0 = 不限（逐位现状）；>0 时取整下限 1，上限 1000/100。
          maxRunsPerHour:
            runsRaw === undefined || !Number.isFinite(runsRaw) || runsRaw <= 0
              ? 0
              : Math.min(1000, Math.max(1, Math.floor(runsRaw))),
          maxSessionsPerRound:
            sessionsRaw === undefined || !Number.isFinite(sessionsRaw) || sessionsRaw <= 0
              ? 0
              : Math.min(100, Math.max(1, Math.floor(sessionsRaw))),
          bootRecoveryWarnSessions: Math.min(10000, Math.max(1, Math.floor(num(g, "bootRecoveryWarnSessions") ?? 50))),
        };
      })(),
      // B3（P5）L2 结构化卡形态：缺省 structured:false = 逐位现状。
      l2Form: (() => {
        const g = obj(personaGroup, "l2Form");
        const maxRaw = num(g, "maxBlockBytes");
        return {
          structured: bool(g, "structured") ?? false,
          maxBlockBytes: Math.min(65536, Math.max(1024, Math.floor(maxRaw ?? 4096))),
        };
      })(),
    },
    pipeline: {
      everyNConversations: num(pipelineGroup, "everyNConversations") ?? 5,
      enableWarmup: bool(pipelineGroup, "enableWarmup") ?? true,
      l1IdleTimeoutSeconds: num(pipelineGroup, "l1IdleTimeoutSeconds") ?? 600,
      l2DelayAfterL1Seconds: num(pipelineGroup, "l2DelayAfterL1Seconds") ?? 10,
      l2MinIntervalSeconds: num(pipelineGroup, "l2MinIntervalSeconds") ?? 900,
      l2MaxIntervalSeconds: num(pipelineGroup, "l2MaxIntervalSeconds") ?? 3600,
      sessionActiveWindowHours: num(pipelineGroup, "sessionActiveWindowHours") ?? 24,
    },
    recall: {
      enabled: bool(recallGroup, "enabled") ?? true,
      // WP1b：缺省 5 → 10（§24/§25.6 k=10 判对 +4.5pp 单独、+10.1pp 与口径合用）。
      // 注：两份 yaml 仍钉 5，改缺省只影响「不受 yaml 覆盖」的部署（global-images env 档）。
      maxResults: num(recallGroup, "maxResults") ?? 10,
      // #135 R1：候选池上游上限（缺省 undefined = maxResults*3 逐位现状；正整数才生效）
      candidateK: (() => {
        const raw = num(recallGroup, "candidateK");
        return raw !== undefined && Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : undefined;
      })(),
      // #135 R2：加权融合（缺省 mode="rrf" 逐位现状；权重非法/负逐项回落占位）
      fusion: (() => {
        const fg = obj(recallGroup, "fusion");
        if (!fg || Object.keys(fg).length === 0) return undefined;
        const mode = str(fg, "mode");
        return {
          mode:
            mode === "weighted"
              ? ("weighted" as const)
              : mode === "normalized"
                ? ("normalized" as const)
                : ("rrf" as const),
          dense: num(fg, "dense"),
          bm25: num(fg, "bm25"),
          fact: num(fg, "fact"),
          recency: num(fg, "recency"),
          validity: num(fg, "validity"),
          recencyHalfLifeDays: num(fg, "recencyHalfLifeDays"),
        };
      })(),
      // #137（W1 双通道）：事实键平行召回通道（缺省**开**，与写侧 factKey.enabled=true / mode=channel 成组；
      // 权重 clamp [0,1]）。缺省不再 return undefined —— 写侧既然缺省建索引，读侧缺省就得能查，
      // 否则命中 pipeline-factory 的 [fact-channel] 开关不一致告警（索引空转）。
      factChannel: (() => {
        const fc = obj(recallGroup, "factChannel");
        const weight = num(fc, "weight");
        const fk = num(fc, "candidateK");
        const fm = num(fc, "minScore");
        const only = strArray(fc, "onlyForTypes");
        return {
          enabled: bool(fc, "enabled") ?? true,
          weight: typeof weight === "number" && weight >= 0 ? Math.min(weight, 1) : 0.6,
          ...(typeof fk === "number" && fk >= 1 ? { candidateK: Math.floor(fk) } : {}),
          ...(typeof fm === "number" && Number.isFinite(fm) ? { minScore: fm } : {}),
          ...(only && only.length > 0 ? { onlyForTypes: only } : {}),
        };
      })(),
      maxCharsPerMemory: num(recallGroup, "maxCharsPerMemory") ?? 0,
      maxTotalRecallChars: num(recallGroup, "maxTotalRecallChars") ?? 0,
      // §28（2026-11-05）：缺省 0 = rank-only（余弦 0.3 是任意刻度、会剪证据）；门交给精排 + maxResults
      scoreThreshold: num(recallGroup, "scoreThreshold") ?? 0,
      // P0-2（issue #2）：native RRF 共识门槛（缺省 undefined=关=逐位现状；负值=关）
      nativeMinRRF: num(recallGroup, "nativeMinRRF"),
      strategy: validateStrategy(str(recallGroup, "strategy")) ?? "hybrid",
      timeoutMs: num(recallGroup, "timeoutMs") ?? 5000,
      // C1：coreRef 排序加成（默认 0.05；0=关；负值 clamp 0——可用性优先，
      // 与 links.minSimilarity 的"拒绝非法回退默认"惯例同款，不在启动路径抛异常）。
      // WP1b（#173-B）：缺省 0 = 关（与生产两份 yaml 的 coreRefBoost:0 一致）。
      // 历史缺省 0.05：删掉 yaml 行会回落 0.05 反向打开通道 ⇒ 缺省必须等值于生产值，
      // 「关」只能写 0，不得靠 delete 关档。
      coreRefBoost: (() => {
        const raw = num(recallGroup, "coreRefBoost");
        if (raw === undefined || !Number.isFinite(raw)) return 0;
        return Math.max(raw, 0);
      })(),
      // R-A1（结构感知召回 spec §2）：排序层结构信号六开关（沿 C1 clamp 模式；
      // inferredPenalty 上界 1 防负 rankKey）。全 0 = 与基线排序逐位一致（关断矩阵）。
      timeBoost: recallSignalBoost(recallGroup, "timeBoost", 0.05),
      recencyBoost: recallSignalBoost(recallGroup, "recencyBoost", 0.03),
      sigWeight: recallSignalBoost(recallGroup, "sigWeight", 0.03),
      inferredPenalty: recallSignalBoost(recallGroup, "inferredPenalty", 0.1, 1),
      // P1-T7（worthiness importance，spec §6）：importance 降权嵌套组（queryExpansion IIFE 先例）。
      // 缺省 enabled false = 零行为变化；开启即真实降权（shadowMode 已按用户 2026-10-14 拍板移除）。
      importancePenalty: (() => {
        const ip = obj(recallGroup, "importancePenalty");
        return {
          enabled: bool(ip, "enabled") ?? false,
          penalty: recallSignalBoost(ip, "penalty", 0.3, 0.9),
        };
      })(),
      // #135 R3：查询时间感知（缺省关 = 逐位现状；boost clamp [0,1]、recentDays >=1 取整）
      presentTemporal: (() => {
        const pt = obj(recallGroup, "presentTemporal");
        const rawDays = num(pt, "recentDays");
        return {
          enabled: bool(pt, "enabled") ?? false,
          boost: recallSignalBoost(pt, "boost", 0.08, 1),
          recentDays: Math.max(1, Math.floor(rawDays !== undefined && Number.isFinite(rawDays) ? rawDays : 30)),
        };
      })(),
      reinforcementWeight: recallSignalBoost(recallGroup, "reinforcementWeight", 0.03),
      moodBoost: recallSignalBoost(recallGroup, "moodBoost", 0),
      // R-A2（spec §2 R4/R6）：候选池通道开关（clamp 模式；graph 两旋钮为比值 clamp [0,1]）
      graphMinStrength: recallSignalBoost(recallGroup, "graphMinStrength", 0.5, 1),
      // WP1b（#173-B）：graphDiscount/sceneBoost 缺省 0 = 关（= 生产两份 yaml 的显式 0）。
      // 历史缺省 0.6/0.04：删 yaml 行会回落成「开」，正是「删键即开通道」的病根；
      // 现在「关」= 显式 0 与「删行」等价（单测 config.recall-defaults 对拍）。
      graphDiscount: recallSignalBoost(recallGroup, "graphDiscount", 0, 1),
      sceneBoost: recallSignalBoost(recallGroup, "sceneBoost", 0),
      // R-A3（性能速赢 E1/E2/E3）：TTL 缓存开关（毫秒，缺省默认开；<=0 = 关；负值 clamp 0）
      queryEmbeddingCacheTtlMs: recallSignalBoost(recallGroup, "queryEmbeddingCacheTtlMs", 60_000),
      // GROW-EVO P2（§2.3）：失效排除总开关（缺省 true = spec 拍板①）
      excludeInvalidated: bool(recallGroup, "excludeInvalidated") ?? true,
      // A3（P1，2026-11-02）：agent 自述行注入面过滤（缺省 false = 逐位现状）
      selfNarration: {
        enabled: bool(obj(recallGroup, "selfNarration"), "enabled") ?? false,
      },
      // #136（W2 软失效）：效期判定模式（缺省 soft，见下方 WP1b 注释）
      validity: (() => {
        const vg = obj(recallGroup, "validity");
        // WP1b（2026-10-31）：缺省 hard → soft。依据 docs/optimization-results.md §11.2
        // （card-soft vs b1off-mm：turnCov +0.6pp / 判对 +1.1pp ns；而 hard 归档 = 「删对旧值就永久丢证据」，
        // nogate-soft vs w2 显示 soft 少损 6.5pp、temporal-reasoning 从 −13.3pp 恢复 0.0pp）。
        // 未知值 → 缺省 soft（不再静默落 hard）。回滚：yaml 显式 validity.mode: hard。
        // Lead 裁决 D：显式非法值 → 落回缺省 soft + 告警（不再静默；回滚仍是显式 validity.mode: hard）。
        const modeRaw = str(vg, "mode");
        const mode: "hard" | "soft" =
          modeRaw === "hard" || modeRaw === "soft"
            ? modeRaw
            : (() => {
                if (modeRaw !== undefined) {
                  warnInvalidConfigOnce(
                    `recall.validity.mode=${modeRaw}`,
                    `recall.validity.mode 取值非法（"${modeRaw}"，合法：soft|hard），已回落缺省 soft`,
                  );
                }
                return "soft" as const;
              })();
        return {
          mode,
          // #148：软失效两旋钮（缺省 = #136 逐位行为）
          softPenalty: Math.min(1, Math.max(0, num(vg, "softPenalty") ?? 0.5)),
          hardOnPresentIntent: bool(vg, "hardOnPresentIntent") ?? true,
        };
      })(),
      // GROW-EVO P3 R10（§3.2）：情感显著度权重（缺省 0 = 恒等；实验轨）
      emotionSalienceWeight: Math.max(0, num(recallGroup, "emotionSalienceWeight") ?? 0),
      sessionReuseTtlMs: recallSignalBoost(recallGroup, "sessionReuseTtlMs", 300_000),
      // V2-1（引擎二 PPR spec E2.1）：PPR 三旋钮（recallSignalBoost clamp 模式，0 可设）。
      // damping 比值 clamp [0,1]（0 = 图通道退化关断）；topK/iterations 取整，topK 0 = 零图候选。
      pprDamping: recallSignalBoost(recallGroup, "pprDamping", 0.85, 1),
      pprTopK: Math.floor(recallSignalBoost(recallGroup, "pprTopK", 10, 100)),
      pprIterations: Math.max(1, Math.floor(recallSignalBoost(recallGroup, "pprIterations", 30, 100))),
      // V2-2（引擎一 spec E1.1）：查询自动扩展（E1.1 默认 true / maxTerms 8 / ttl 10min / timeout 8s）
      // 2026-10-19 热路径改造：hotPathTimeoutMs（hybrid-fallback 扩展等待帽，0=旧行为全额等待，
      // 缺省 1500）+ negativeTtlMs（失败负缓存，0=关，缺省 30000）——journal 实证 expand
      // 顶满 4s clamp 连环黑洞治理（LLM RTT 实测 2.2-2.4s 超热路预算）。
      queryExpansion: (() => {
        const qe = obj(recallGroup, "queryExpansion");
        return {
          enabled: bool(qe, "enabled") ?? true,
          maxTerms: Math.max(1, Math.floor(recallSignalBoost(qe, "maxTerms", 8, 32))),
          ttlMs: recallSignalBoost(qe, "ttlMs", 600_000),
          timeoutMs: Math.max(1000, recallSignalBoost(qe, "timeoutMs", 8000)),
          // 2026-11-27：1500 → 300。依据是当前代际 recall journal 的 expand 分档
          // （82 轮）：{0:8, 1-50:0, 50-300:0, 300-1200:0, 1200-1600:60, >1600:0}。
          // 即扩展只有两个模态——缓存命中（≈0ms，正常拿到词）与顶满帽（60 轮，
          // 73%，等满 1.5s 之后拿到的仍是 []）。**中间带一个样本都没有**，所以把
          // 帽降到 300ms 不会损失任何「本来能拿到」的扩展词，却每轮省约 1.2s
          // （journal total p50 1787ms，其中这 1.5s 是 l1 里串行等待的死时间）。
          // 注意 0 不等于「不等」——0 是旧行为全额等待，所以这里用 300 而不是 0。
          hotPathTimeoutMs: Math.max(0, Math.floor(recallSignalBoost(qe, "hotPathTimeoutMs", 300))),
          negativeTtlMs: Math.max(0, Math.floor(recallSignalBoost(qe, "negativeTtlMs", 30_000))),
        };
      })(),
      // B3（W4）：查询改写（默认开）。门很窄——只在短句或带指代标记时才改写，
      // 长句自足改写纯亏时延；LLM 帽内没返回就用本地拼接，所以这里开着的真实代价
      // 只是「命中门时最多等 timeoutMs」（缺省 1200ms）而不是每轮固定支出。
      queryRewrite: (() => {
        const qr = obj(recallGroup, "queryRewrite");
        return {
          enabled: bool(qr, "enabled") ?? true,
          maxTurns: Math.max(1, Math.floor(recallSignalBoost(qr, "maxTurns", 3, 8))),
          timeoutMs: Math.max(300, Math.floor(recallSignalBoost(qr, "timeoutMs", 1200))),
          ttlMs: Math.max(0, Math.floor(recallSignalBoost(qr, "ttlMs", 600_000))),
          negativeTtlMs: Math.max(0, Math.floor(recallSignalBoost(qr, "negativeTtlMs", 60_000))),
          maxChars: Math.max(40, Math.floor(recallSignalBoost(qr, "maxChars", 240))),
          triggerMaxChars: Math.max(0, Math.floor(recallSignalBoost(qr, "triggerMaxChars", 24))),
        };
      })(),
      // V2-3（引擎三 E3.1/E3.2）注意力平衡旋钮（默认开）+ RV2-2 精排重设计（相关度主导）
      exploreSlot: bool(recallGroup, "exploreSlot") ?? true,
      conclusionRelaxedForAnalytical: bool(recallGroup, "conclusionRelaxedForAnalytical") ?? true,
      // Batch C C-b（#77 伴生 · survey F6b）：检索期重算衰减乘子（缺省关=逐位现状；
      // halfLifeDays 非有限/负 → 30 缺省，正值 floor）
      ageDecay: (() => {
        const ad = obj(recallGroup, "ageDecay");
        // ?? NaN：num() 返回 number|undefined 而 Number.isFinite 无 type predicate（TS18048/TS2345）；NaN → 30 缺省，行为不变
        const hl = num(ad, "halfLifeDays") ?? NaN;
        return {
          enabled: bool(ad, "enabled") ?? false,
          halfLifeDays: Number.isFinite(hl) && hl > 0 ? Math.floor(hl) : 30,
        };
      })(),
      // B1 生产化（bench/recall-opt G1）：注入块时间序 + 包裹语（缺省关/legacy=逐位现状）
      injectTimeSort: (() => {
        const its = obj(recallGroup, "injectTimeSort");
        return { enabled: bool(its, "enabled") ?? false };
      })(),
      // #172-②/WP1b：三档；未知值回落当前缺省（单一常量 inject-wrapper.ts:INJECT_WRAPPER_DEFAULT）。
      // 缺省 legacy → calibrated：legacy/neutral 都在「先声明可能不相关」（§24.9 拒答占深池 A 臂错误 75%）。
      injectWrapper: injectWrapperModeOf(str(recallGroup, "injectWrapper")),
      // #169 证据包：缺省关（enabled=false 时钩子路整段早退，零行为变化）
      evidencePack: (() => {
        const ep = obj(recallGroup, "evidencePack");
        const adjacentRaw = num(ep, "adjacent");
        const windowRaw = num(ep, "windowMinutes");
        const maxExtraRaw = num(ep, "maxExtraLines");
        const maxRowsRaw = num(ep, "maxSessionRows");
        const clampI = (v: number | undefined, lo: number, hi: number, dflt: number): number =>
          typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.floor(v))) : dflt;
        return {
          enabled: bool(ep, "enabled") ?? false,
          adjacent: clampI(adjacentRaw, 0, 3, 1),
          windowMinutes: clampI(windowRaw, 0, 24 * 60, 30),
          maxExtraLines: clampI(maxExtraRaw, 0, 24, 6),
          maxSessionRows: clampI(maxRowsRaw, 1, 5000, 400),
        };
      })(),
      timeProxFallbackEnabled: bool(recallGroup, "timeProxFallbackEnabled") ?? false,
      // F-CLUSTER v2：召回折叠总开关（缺省 false = 现行为）。类型声明 config.ts:100
      // 自 09-26 存在，但逐键装载遗漏 → yaml true 装不进运行时（2026-09-30 实锤 fcVal=undefined）。
      foldClusterEnabled: bool(recallGroup, "foldClusterEnabled") ?? false,
      // #179（2026-11-02）：选线尺 + 注入装配。新键缺省 = 今天行为（mode off / fold 关 / 预算全 null）。
      layerRuler: (() => {
        const lr = obj(recallGroup, "layerRuler");
        const modeRaw = str(lr, "mode");
        const ratioRaw = num(lr, "keepRatio");
        const minRaw = num(lr, "minPerLayer");
        const fl = obj(lr, "floor");
        const lambdaRaw = num(lr, "lengthLambda");
        const marginRaw = num(lr, "margin");
        const dedupeRaw = num(lr, "dedupeSim");
        const budgetRaw = num(lr, "budgetMs");
        const flModel = str(fl, "model");
        const flDims = num(fl, "dims");
        const flValue = num(fl, "value");
        return {
          mode: modeRaw === "shadow" || modeRaw === "enforce" ? modeRaw : "off",
          keepRatio:
            typeof ratioRaw === "number" && Number.isFinite(ratioRaw) && ratioRaw > 0 ? Math.min(1, ratioRaw) : 0.67,
          minPerLayer: typeof minRaw === "number" && Number.isFinite(minRaw) && minRaw >= 1 ? Math.floor(minRaw) : 1,
          floor:
            flModel &&
            typeof flDims === "number" &&
            Number.isFinite(flDims) &&
            flDims > 0 &&
            typeof flValue === "number" &&
            Number.isFinite(flValue)
              ? { model: flModel, dims: Math.floor(flDims), value: flValue }
              : null,
          // v2：非有限/负 → 缺省（0=不折扣 / null=不裁）；上限 1 避免把余弦压成负数主导
          lengthLambda:
            typeof lambdaRaw === "number" && Number.isFinite(lambdaRaw) && lambdaRaw > 0 ? Math.min(1, lambdaRaw) : 0,
          margin: typeof marginRaw === "number" && Number.isFinite(marginRaw) && marginRaw >= 0 ? marginRaw : null,
          dedupeSim:
            typeof dedupeRaw === "number" && Number.isFinite(dedupeRaw) && dedupeRaw > 0 && dedupeRaw <= 1
              ? dedupeRaw
              : null,
          // v3：预算过小（<50）视为手滑回落缺省 300；上限 5000 = 与 /v3/recall 同步硬超时同量级
          budgetMs:
            typeof budgetRaw === "number" && Number.isFinite(budgetRaw) && budgetRaw >= 50
              ? Math.min(5000, Math.floor(budgetRaw))
              : 300,
        };
      })(),
      injection: (() => {
        const inj = obj(recallGroup, "injection");
        const bi = obj(inj, "budgetByIntent");
        // 标准档缺省（2026-11-03 LME90 标定）：没写这个键 = 按标准走，不是「全不限」。
        // 2026-11-04：maxChars 标准档由 2400 抬到 6000（回填/窗填满/会话份额落地后重标定，见
        // config.injection-standard.test.ts 的实测曲线与 docs/adr/0024 增补四）。
        const STANDARD_INJECTION_MAX_CHARS = 6000;
        const STANDARD_BUDGET: Record<"empty" | "continuation" | "self" | "info", number | null> = {
          empty: 0,
          continuation: 1,
          self: null,
          info: null,
        };
        const budgetOf = (k: "empty" | "continuation" | "self" | "info"): number | null => {
          if (!(k in bi)) return STANDARD_BUDGET[k];
          // 这里必须读原始值：num() 对 null 与写错都返回 undefined，会把「显式 null（不限）」
          // 与「写错」混为一谈——那正是审查抓到的「写错被静默翻译成不限」。
          const v = (bi as Record<string, unknown>)[k];
          // 显式 null = 不限（回滚通道）；非负整数 = 保留几条；其余视为写错，回落标准档并告警。
          if (v === null) return null;
          if (typeof v === "number" && Number.isFinite(v) && v >= 0) return Math.floor(v);
          warnInvalidConfigOnce(
            `recall.injection.budgetByIntent.${k}`,
            `recall.injection.budgetByIntent.${k}=${String(v)} 非法（需 null/非负整数），已回落到标准档 ${String(STANDARD_BUDGET[k])}`,
          );
          return STANDARD_BUDGET[k];
        };
        const capRaw = num(inj, "maxLineChars");
        return {
          foldIdentical: bool(inj, "foldIdentical") ?? false,
          maxLineChars: typeof capRaw === "number" && Number.isFinite(capRaw) && capRaw > 0 ? Math.floor(capRaw) : null,
          // 标准档缺省 6000（2026-11-04 LME90 重标定：6000 → 0.922 / refused 5.6%，2400 → 0.74–0.76；
          // 旧曲线 2400→0.778 / 3600→0.789 测于回填与证据窗填满之前，窗填不满时加预算买不到覆盖）。
          // 三种显式写法各有既定语义：null = 不限（唯一回滚通道）；0 = 彻底不注入（硬零预算）；
          // 负数/非数字 = 配置写错，按标准档回落并告警——绝不把「写错」静默翻译成「不限」。
          maxChars: (() => {
            if (!("maxChars" in inj)) return STANDARD_INJECTION_MAX_CHARS;
            const v = (inj as Record<string, unknown>)["maxChars"];
            if (v === null) return null;
            if (typeof v === "number" && Number.isFinite(v) && v >= 0) return Math.floor(v);
            warnInvalidConfigOnce(
              "recall.injection.maxChars",
              `recall.injection.maxChars=${String(v)} 非法（需 null/非负数），已回落到标准档 ${String(STANDARD_INJECTION_MAX_CHARS)}`,
            );
            return STANDARD_INJECTION_MAX_CHARS;
          })(),
          budgetByIntent: {
            empty: budgetOf("empty"),
            continuation: budgetOf("continuation"),
            self: budgetOf("self"),
            info: budgetOf("info"),
          },
        };
      })(),
      // Task CAL C1：结论层注入前截断（默认 2000，0=不截断；负值/非有限沿 recallSignalBoost clamp 模式）
      // 审查修补 I①：enabled 总开关（缺省 true=现行为）；I③：cacheTtlMs 独立 TTL
      // （缺省 undefined → 运行期回落 sessionReuseTtlMs；显式 0=关；负值 clamp 0）
      conclusionLayer: (() => {
        const cl = obj(recallGroup, "conclusionLayer");
        return {
          enabled: bool(cl, "enabled") ?? true,
          maxCharsPerMemory: recallSignalBoost(cl, "maxCharsPerMemory", 2000),
          // Batch B F2（2026-10-20）：截断模式（"chars"=码点中句现状 | "sentences"=句界；
          // 缺省/非法回落 "chars"=逐位现状）与结论层总预算（缺省 undefined=关；
          // 负/非有限→0=关；正数 floor）
          truncateMode: (() => {
            const raw = str(cl, "truncateMode");
            return raw === "sentences" ? "sentences" : "chars";
          })(),
          maxTotalChars: (() => {
            const raw = num(cl, "maxTotalChars");
            return raw === undefined ? undefined : Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
          })(),
          // v18-c：结论块低密度门阈值（clamp [0,1]；缺省 undefined = 关逐位现状）
          minUniqRatio: (() => {
            const raw = num(cl, "minUniqRatio");
            return raw === undefined ? undefined : Math.min(1, Math.max(0, raw));
          })(),
          // #99 F1（2026-10-25）：textHitMaxTokenRatio 解析退役（键三面退役；历史 yaml 残留
          // 此键被解析器静默忽略——候选集占比自指病灶，见 selectL2Conclusions 处注释）。
          cacheTtlMs: (() => {
            const raw = num(cl, "cacheTtlMs");
            return raw === undefined ? undefined : Math.max(0, Math.floor(raw));
          })(),
          // #53：L2 结论层 textHit IDF 加权排序（缺省 false=逐位现状）
          idfWeighted: bool(cl, "idfWeighted") ?? false,
          // R71-A1（2026-10-19）：work_fact 候选 bm25 预地板（负值 clamp 0=off；缺省 undefined=off；
          // #99 F2 后为 legacy 绝对分口径，minBm25RelRatio 并存时相对门优先）
          minBm25Rel: (() => {
            const raw = num(cl, "minBm25Rel");
            return raw === undefined ? undefined : Math.max(0, raw);
          })(),
          // #99 F2（2026-10-25）：bm25 地板相对化 α（clamp [0,1]；缺省 undefined=off；
          // 门槛 = α×本候选池最大 raw rel，刻度无关免重定标）
          minBm25RelRatio: (() => {
            const raw = num(cl, "minBm25RelRatio");
            return raw === undefined ? undefined : Math.min(1, Math.max(0, raw));
          })(),
          // #138（2026-10-28）：结论行条数上限（缺省 undefined = 运行期取 floor(maxResults/2)；
          // 非有限/负 → 0 = 结论层零行；正数 floor）
          maxConclusions: (() => {
            const raw = num(cl, "maxConclusions");
            return raw === undefined ? undefined : Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
          })(),
          // #138（2026-10-28）：结论层查询路由（缺省 off = 逐位现状；assistantRecall 显式开；
          // #141 增 intent = 按查询意图分阶段分预算）
          routing: (() => {
            const raw = str(cl, "routing");
            return raw === "assistantRecall" || raw === "intent" ? raw : "off";
          })(),
          // #141（2026-10-28）：结论必带源证据（缺省 off；require 显式开）
          pairing: str(cl, "pairing") === "require" ? "require" : "off",
          // #141：复合单元槽位成本（clamp [1,3]；缺省 undefined → layered-budget 缺省 1.5）
          slotCost: (() => {
            const raw = num(cl, "slotCost");
            return raw === undefined || !Number.isFinite(raw) ? undefined : Math.min(3, Math.max(1, raw));
          })(),
          // #141：表示仲裁（缺省 off；redundant 显式开）与冗余阈值（clamp [0,1]）
          arbitrate: str(cl, "arbitrate") === "redundant" ? "redundant" : "off",
          arbitrateThreshold: (() => {
            const raw = num(cl, "arbitrateThreshold");
            return raw === undefined || !Number.isFinite(raw) ? undefined : Math.min(1, Math.max(0, raw));
          })(),
          // R71-A2（2026-10-19）：结论层 rerank 门——mode 非法值回落 "shadow"（shadow-first；
          // minScore 非有限回落 undefined=运行期取 -1.0 缺省）
          rerankGate: (() => {
            const rg = obj(cl, "rerankGate");
            if (!rg || Object.keys(rg).length === 0) return undefined; // 缺键=undefined（零配置逐位现状）
            const rawMode = str(rg, "mode");
            const mode = rawMode === "enforce" || rawMode === "off" ? rawMode : "shadow";
            const minScore = num(rg, "minScore");
            return {
              mode,
              ...(minScore !== undefined && Number.isFinite(minScore) ? { minScore } : {}),
            };
          })(),
        };
      })(),
      // #78 R-b：结论卡身世回捞读面开关（代码缺省关=逐位现状；yaml 显式开——#77 三键同款）。
      // maxExtraLines 缺省 2；负值 clamp 0（=关）；非数字/非有限（num()→undefined）回落缺省 2。
      smallToBig: (() => {
        const sb = obj(recallGroup, "smallToBig");
        return {
          enabled: bool(sb, "enabled") ?? false,
          maxExtraLines: (() => {
            const raw = num(sb, "maxExtraLines");
            return raw === undefined ? 2 : raw > 0 ? Math.floor(raw) : 0;
          })(),
          // #138（2026-10-28）：上下文行预算归属（缺省 shared = 逐位现状；additive 显式开）
          budget: (() => {
            const raw = str(sb, "budget");
            return raw === "additive" || raw === "slot" ? raw : "shared";
          })(),
          // #138（2026-10-28）：回捞证据行按查询相关性取（缺省 true = 质量修复；false 回滚旧序）
          relevanceRanked: bool(sb, "relevanceRanked") ?? true,
        };
      })(),
      // R71-C（2026-10-19）：fts-only 降级注入帽（缺省 2；非负整数 floor；非数字=undefined=运行期取 2）
      ftsOnlyInjectCap: (() => {
        const raw = num(recallGroup, "ftsOnlyInjectCap");
        return raw === undefined ? undefined : Math.max(0, Math.floor(raw));
      })(),
      // #54：召回注入动态 topK（分数分布 elbow；缺省 false=逐位现状；clamp 见类型注释）
      dynamicTopK: (() => {
        const dk = obj(recallGroup, "dynamicTopK");
        const minTopKRaw = Math.floor(num(dk, "minTopK") ?? 2);
        const dropRatioRaw = num(dk, "dropRatio") ?? 0.5;
        return {
          enabled: bool(dk, "enabled") ?? false,
          minTopK: Math.min(50, Math.max(1, minTopKRaw)),
          dropRatio: Math.min(1, Math.max(0.01, dropRatioRaw)),
        };
      })(),
      // RV2-2（精排重设计）：相关度主导四因子（默认 0.7/0.15/0.1/0.05——relevance ≥70% 契约；
      // 负值 clamp 0；全 0 = 关断恒等；relevance=0 = 纯时间/显著排序，预期行为变更已登记）
      rerankWeights: (() => {
        const rw = obj(recallGroup, "rerankWeights");
        return {
          relevance: recallSignalBoost(rw, "relevance", 0.7),
          timeProx: recallSignalBoost(rw, "timeProx", 0.15),
          significance: recallSignalBoost(rw, "significance", 0.1),
          coreRef: recallSignalBoost(rw, "coreRef", 0.05),
        };
      })(),
      // DS-RECALL-MERGE-001（合并召回）：/v3/recall 核心单点端点。
      // enabled 缺省 false = 逐位现状（关断矩阵纪律：yaml 显式开启前代理链路零变化）；
      // timeoutMs 缺省 5000 与 recall.timeoutMs 同族，负值/非有限 clamp 0（0 = 立即超时，
      // 语义自毁不拦——运维误配会以 504+代理降级 loud 显形，不静默）。
      v3Recall: (() => {
        const vr = obj(recallGroup, "v3Recall");
        return {
          enabled: bool(vr, "enabled") ?? false,
          timeoutMs: Math.max(0, num(vr, "timeoutMs") ?? 5000),
          // task-100：L1 向量腿预算（缺省 2000，clamp [200,15000]；0 = 关闭预算 = 逐位旧行为）。
          // 依据（task-93 真日志 n=144）：recall 端到端 P50=4260ms、l1 占 99.5%，其中远端
          // embedding 单次 282ms–19.3s；插件侧 recallTimeoutMs=2500 ⇒ 不给腿预算就是过半轮次空手。
          l1BudgetMs: (() => {
            const raw = num(vr, "l1BudgetMs");
            if (raw === undefined) return 2000;
            if (!Number.isFinite(raw) || raw <= 0) return 0;
            return Math.min(15000, Math.max(200, Math.floor(raw)));
          })(),
          // task-100：超预算回落策略（缺省 fts = 用已算完的 FTS 腿继续组装；none = 旧行为）。
          l1Fallback: str(vr, "l1Fallback") === "none" ? ("none" as const) : ("fts" as const),
        };
      })(),
      // P1 召回质量（spec §4.3，task-1）：精排 rerank provider 面（与 rerankWeights 不同概念）。
      // enabled 缺省 false + provider 缺省 none = 逐位现状；校验沿 embedding 先例
      // （不抛异常，configError + enabled 强制 false）。timeoutMs 负值 clamp 0（v3Recall
      // loud 显形先例）；candidates clamp [1,100] 取整（0 抬到 1，关断走 enabled 开关）；
      // minScore 任意有限数透传（负值合法）；local.idleUnloadMs 负值 clamp 0（0 = 常驻）。
      rerank: (() => {
        const rr = obj(recallGroup, "rerank");
        const providerRaw = str(rr, "provider") ?? "none";
        let provider: RecallRerankConfig["provider"];
        let enabled = bool(rr, "enabled") ?? false;
        let configError: string | undefined;
        if (VALID_RERANK_PROVIDERS.includes(providerRaw as RecallRerankConfig["provider"])) {
          provider = providerRaw as RecallRerankConfig["provider"];
        } else {
          configError =
            `Rerank provider '${providerRaw}' is not supported (valid: siliconflow, dashscope, local, none). ` +
            "Rerank has been disabled.";
          provider = "none";
          enabled = false;
        }
        const apiKey = str(rr, "apiKey") ?? "";
        if ((provider === "siliconflow" || provider === "dashscope") && !apiKey) {
          configError = `Rerank provider '${provider}' requires 'apiKey' to be set. Rerank has been disabled.`;
          enabled = false;
        }
        const localGroup = obj(rr, "local");
        return {
          enabled,
          provider,
          apiKey,
          baseUrl: str(rr, "baseUrl") ?? "",
          model: str(rr, "model") ?? "",
          timeoutMs: Math.max(0, num(rr, "timeoutMs") ?? 800),
          candidates: Math.max(1, Math.floor(recallSignalBoost(rr, "candidates", DEFAULT_RERANK_CANDIDATES, 100))),
          // #135 R4：非法 mode 回落 "rerank"（逐位现状），静默回落
          mode: str(rr, "mode") === "filter" ? ("filter" as const) : ("rerank" as const),
          // #144：filter 的判定尺子（缺省 floor = 逐位现状）。归一/夹取口径见
          // core/recall/rerank/filter-ruler.ts——与 auto-recall、离线校准脚本同源，别在此另写一套。
          filterRule: normalizeRerankFilterRule(str(rr, "filterRule")),
          filterMarginTop: normalizeRerankFilterMarginTop(num(rr, "filterMarginTop")),
          filterKeepRatio: normalizeRerankFilterKeepRatio(num(rr, "filterKeepRatio")),
          // #145：缺省按 provider 原生刻度取值（local logit −10.5 / 云 0..1 刻度 sigmoid(−10.5)），
          // 显式 yaml / config-override 值逐位优先（num() 命中即不取缺省）。
          minScore: num(rr, "minScore") ?? defaultRerankMinScore(provider),
          local: {
            modelDir: optStr(localGroup, "modelDir") ?? "",
            idleUnloadMs: recallSignalBoost(localGroup, "idleUnloadMs", 600_000),
          },
          configError,
        };
      })(),
      // B2-b：MMR 多样性重排（缺省关=逐位现状）
      mmr: (() => {
        const mmrGroup = obj(recallGroup, "mmr");
        const lambdaRaw = num(mmrGroup, "lambda");
        return {
          enabled: bool(mmrGroup, "enabled") ?? false,
          lambda: lambdaRaw === undefined || !Number.isFinite(lambdaRaw) ? 0.7 : Math.min(1, Math.max(0, lambdaRaw)),
        };
      })(),
    },
    // T5（用户 2026-09-22 拍板定案）：召回/灵魂注入日志——memory 层级独立组（缺省 false=逐位现状）；
    // 大小轮转/数量上限全可配（clamp：rotationSizeMB (0,100]、maxFiles [1,100]）。
    recallJournal: {
      enabled: bool(recallJournalGroup, "enabled") ?? false,
      rotationSizeMB: (() => {
        const raw = num(recallJournalGroup, "rotationSizeMB");
        if (raw === undefined || !Number.isFinite(raw) || raw <= 0) return 5;
        return Math.min(raw, 100);
      })(),
      maxFiles: (() => {
        const raw = num(recallJournalGroup, "maxFiles");
        if (raw === undefined || !Number.isFinite(raw) || raw < 1) return 5;
        return Math.min(Math.floor(raw), 100);
      })(),
    },
    embedding: {
      enabled: embeddingEnabled,
      provider: embeddingProvider,
      baseUrl: embeddingBaseUrl,
      apiKey: embeddingApiKey,
      model: str(embeddingGroup, "model") ?? defaultModel,
      dimensions: num(embeddingGroup, "dimensions") ?? defaultDimensions,
      sendDimensions: bool(embeddingGroup, "sendDimensions") ?? true,
      conflictRecallTopK: num(embeddingGroup, "conflictRecallTopK") ?? 5,
      maxInputChars: num(embeddingGroup, "maxInputChars") ?? 5000,
      timeoutMs: num(embeddingGroup, "timeoutMs") ?? 10_000,
      maxBatchSize: (() => {
        const raw = num(embeddingGroup, "maxBatchSize");
        if (raw === undefined || !Number.isFinite(raw)) return 256;
        return Math.min(2048, Math.max(1, Math.floor(raw)));
      })(),
      // 2026-11-03 发车节流（缺省 0 = 关 = 逐位现状）：间隔 clamp [0, 60s]，字符预算 clamp ≥1000。
      paceMinIntervalMs: (() => {
        const raw = num(embeddingGroup, "paceMinIntervalMs");
        if (raw === undefined || !Number.isFinite(raw) || raw <= 0) return 0;
        return Math.min(60_000, Math.floor(raw));
      })(),
      charsPerMinute: (() => {
        const raw = num(embeddingGroup, "charsPerMinute");
        if (raw === undefined || !Number.isFinite(raw) || raw <= 0) return 0;
        return Math.max(1_000, Math.floor(raw));
      })(),
      recallTimeoutMs: num(embeddingGroup, "recallTimeoutMs") ?? undefined,
      captureTimeoutMs: num(embeddingGroup, "captureTimeoutMs") ?? undefined,
      modelCacheDir: optStr(embeddingGroup, "modelCacheDir"),
      configError: embeddingConfigError,
    },
    storeBackend,
    bm25: {
      enabled: bool(bm25Group, "enabled") ?? true,
      language: (str(bm25Group, "language") === "en" ? "en" : "zh") as "zh" | "en",
    },
    memoryCleanup,
    // report.* 不再解析（2026-11-07）：reporter 从未被 initReporter() 初始化，理由见 ReportConfig 删除处的墓碑注释（:1312）。
    llm: (() => {
      const llmGroup = obj(c, "llm");
      // DSH 特化（2026-11-01，ADR-0020）：provider 唯一取值 "openai"（OpenAI 兼容端点直连）。
      // 原 "proxy"（走 context_proxy + memory 系统用户 key）随 MemoryProxy 整包退场下线；
      // 类型已收窄到单值，残留的 yaml provider: "proxy" 在启动期由 gateway/llm-resolver.ts 报错。
      const provider: "openai" = "openai";
      return {
        enabled: bool(llmGroup, "enabled") ?? false,
        baseUrl: str(llmGroup, "baseUrl") ?? "https://api.openai.com/v1",
        apiKey: str(llmGroup, "apiKey") ?? "",
        model: str(llmGroup, "model") ?? "gpt-4o",
        maxTokens: num(llmGroup, "maxTokens") ?? 4096,
        timeoutMs: num(llmGroup, "timeoutMs") ?? 120_000,
        // T2（多提供商兼容）：max_tokens 上限（缺省 131072=Ark 上限；config-first 钳制）
        maxTokensLimit: num(llmGroup, "maxTokensLimit") ?? 131072,
        provider,
        stream: bool(llmGroup, "stream") ?? false,
      };
    })(),
    // G/H/I/J 真记忆生命周期（config-first：yaml 值真实生效）
    links,
    coreMemory,
    lifecycle,
    evolution,
    search,
    // 场景块治理（DS-SCENE-GOV-001）：enabled 缺省 false，生产零变化
    sceneGovernance,
    // task-73：core wiki 薄转发（/v3/wiki/{list,search}）
    wiki,
    // D-3：敏感性标注门（yaml memory.sensitivity.extractionEnabled；缺省 false）
    sensitivity: {
      extractionEnabled: bool((c.sensitivity ?? {}) as Record<string, unknown>, "extractionEnabled") ?? false,
    },
    // P1-T7：worthiness importance 写入面门（yaml memory.worthiness.extractionEnabled；
    // 缺省 false = 抽取 prompt 字节不变，LLM 不产出 importance 字段，逐位现状）
    worthiness: {
      extractionEnabled: bool((c.worthiness ?? {}) as Record<string, unknown>, "extractionEnabled") ?? false,
    },
    // #28（R5 统一抽取扩展门）：yaml memory.extractionExtensions.enabled；缺省 false=逐位现状。
    extractionExtensions: {
      enabled: bool((c.extractionExtensions ?? {}) as Record<string, unknown>, "enabled") ?? false,
    },
    // #红队②（task-60）：yaml memory.auth.*；三项缺省全关 = 逐位沿用今天的服务级信任。
    // 取值解释（含「写了但写错」的 fail-secure）只在 gateway/auth-binding.ts 一处定义。
    auth: {
      requireUserBinding: bool((c.auth ?? {}) as Record<string, unknown>, "requireUserBinding") ?? false,
      unknownPrincipalPolicy: (() => {
        const raw = (c.auth as Record<string, unknown> | undefined)?.["unknownPrincipalPolicy"];
        return parseUnknownPrincipalPolicy(typeof raw === "string" ? raw : undefined, "off");
      })(),
      adminBypassEnabled: bool((c.auth ?? {}) as Record<string, unknown>, "adminBypassEnabled") ?? false,
      // task-68：team 归属三档 + 白名单。取值解释同样只在 gateway/team-ownership.ts
      // 一处定义（未知非空 → enforce，宁严不松）。
      requireTeamOwnership: (() => {
        const raw = (c.auth as Record<string, unknown> | undefined)?.["requireTeamOwnership"];
        return parseTeamOwnershipMode(typeof raw === "string" ? raw : undefined, "off");
      })(),
      teamOwnershipWhitelist: normalizeTeamOwnershipWhitelist(
        (c.auth as Record<string, unknown> | undefined)?.["teamOwnershipWhitelist"],
      ),
    },
    // Skill: passthrough — let the host wiring call resolveSkillConfig() with
    // ambient probes (TCVDB / COS / embedding / LLMRunner). We don't apply
    // defaults here so the resolver remains the single source of truth.
    skill:
      c.skill && typeof c.skill === "object" && !Array.isArray(c.skill)
        ? (c.skill as import("./core/skill/types.js").SkillConfigInput)
        : undefined,
  };
}

// ============================
// Helper functions
// ============================

/** Get sub-object by key, or empty object if missing. */
function obj(c: Record<string, unknown>, key: string): Record<string, unknown> {
  const v = c[key];
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function str(src: Record<string, unknown>, key: string): string | undefined {
  const v = src[key];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function normalizePromptMode(value: string | undefined, fallback: MemoryPromptMode = "chat"): MemoryPromptMode {
  if (value === "code" || value === "chat") return value;
  return fallback;
}

function optStr(src: Record<string, unknown>, key: string): string | undefined {
  const v = src[key];
  return typeof v === "string" ? v : undefined;
}

function num(src: Record<string, unknown>, key: string): number | undefined {
  const v = src[key];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function bool(src: Record<string, unknown>, key: string): boolean | undefined {
  const v = src[key];
  return typeof v === "boolean" ? v : undefined;
}

function strArray(src: Record<string, unknown>, key: string): string[] | undefined {
  const v = src[key];
  if (!Array.isArray(v)) return undefined;
  return v.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

/**
 * 非法配置值的一次性告警（Lead 裁决 D，2026-10-31）：显式写了但取值非法时，既要落回缺省，
 * 也要在日志里留下痕迹——静默回落正是「yaml 里明明写了 hard、实际跑的是别的」这类
 * 三套真源漂移的温床。同 key+value 只喊一次，避免 parseConfig 被反复调用时刷屏。
 */
const CONFIG_WARNED = new Set<string>();

export function __resetConfigWarningsForTests(): void {
  CONFIG_WARNED.clear();
}

function warnInvalidConfigOnce(key: string, message: string): void {
  if (CONFIG_WARNED.has(key)) return;
  CONFIG_WARNED.add(key);
  // config 层没有 logger（logger 依赖 config，不能反向引用），直接走 console.warn：
  // gateway/plugin 均把 console 收进自己的日志流。
  console.warn(`[tdai-config] ${message}`);
}

const VALID_STRATEGIES: RecallConfig["strategy"][] = ["embedding", "keyword", "hybrid"];

/** P1（spec §4.3，task-1）：rerank provider 白名单（local = Task 3 可插拔 id）。 */
const VALID_RERANK_PROVIDERS: RecallRerankConfig["provider"][] = ["siliconflow", "dashscope", "local", "none"];

/**
 * Validate recall strategy against whitelist.
 * Returns the strategy if valid, undefined otherwise (caller falls back to default).
 */
function validateStrategy(value: string | undefined): RecallConfig["strategy"] | undefined {
  if (!value) return undefined;
  return VALID_STRATEGIES.includes(value as RecallConfig["strategy"]) ? (value as RecallConfig["strategy"]) : undefined;
}

/**
 * Normalize a cleanup time string.
 *
 * The input must follow "HH:MM" or "H:MM" format (24-hour clock).
 * If the time is valid, it returns the normalized format "HH:MM"
 * with leading zeros added when necessary.
 * If the format is invalid or the time is out of range
 * (hour: 0–23, minute: 0–59), it returns undefined.
 *
 * Examples:
 * normalizeCleanTime("3:05")  -> "03:05"
 * normalizeCleanTime("03:05") -> "03:05"
 * normalizeCleanTime("23:59") -> "23:59"
 *
 * normalizeCleanTime("24:00") -> undefined   // hour out of range
 * normalizeCleanTime("12:60") -> undefined   // minute out of range
 * normalizeCleanTime("3:5")   -> undefined   // minute must have two digits
 * normalizeCleanTime("abc")   -> undefined   // invalid format
 */
function normalizeCleanTime(input: string | undefined): string | undefined {
  if (!input) return undefined;
  const trimmed = input.trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (!m) return undefined;

  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm)) return undefined;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return undefined;

  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}
