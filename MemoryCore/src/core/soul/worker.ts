/**
 * soul/worker.ts —— 自维护人格后台工作者（m00527，2026-11-05 用户拍板「LLM 全自动维护、
 * 全生命周期 0 人工参与」，禁止框架态）。
 *
 * 一轮做的事（全部确定性可测，LLM 只是候选来源之一）：
 *  1) 存量槽导入（首次迁移）：core_memory 的 identity/self_identity/strict_rule/core_value
 *     逐行过 classifyLine——事件句/阶段词/项目专名/纯方法论进 method 池（不注入），
 *     红线进 boundary，两难句进 values，第一人称特质进 identity。
 *  2) 语料生长：近 windowDays 的 L1 记录逐句分类，同一句在不同记录里独立出现 ≥ minEvidence
 *     次才准入（证据独立性门 + 事件句门 + 两难门 + 变更率门 + 预算门，全在 gates.ts）。
 *  3) LLM 候选（可选）：rewriter 产出的 {layer,text} 与语料候选同门同权处理——LLM 不获得
 *     任何写权，只是又一个候选来源（证据仍需来自真实记录 id）。
 *  4) 生命周期：30 天无新证据降级（weight×0.7 且降序），90 天或矛盾 2 次冻结（退出注入，
 *     保留可复活）；新证据命中即复活。只增不减——任何路径都不删除条目。
 *  5) 合并：同层相似 ≥ mergeSimilarity 并入权重最高者，被并者 state=merged + mergedInto +
 *     别名累积（可拆回）。
 *  6) 心境：L1 affect 信号 → 情绪事件（对象未知标「未定位」）→ 按半衰期积分成心境，
 *     写 soul_state（既有表）——与基线比而非绝对档位。
 *  7) 账本：准入/拒绝/更新/合并/降级/冻结/复活逐条落 soul_ledger（含 gates/reason/
 *     before 快照）——0 人工审核的前提是全程可回放、可回滚，而不是「相信模型」。
 *
 * 一切外部依赖都可缺席：缺 store 方法=该阶段跳过并如实标注 skipped（不假装成功）。
 */
import { createHash } from "node:crypto";
import type { CoreTenant, IMemoryStore, SoulEpisodeProvisionResult } from "../store/types.js";
import type { SoulMoodEventInsert } from "../store/soul-event-types.js";
import type { Logger } from "../types.js";
import {
  personProfileMaxPerTick,
  type PersonProfileReport,
  type PersonProfileStorePort,
  type PersonProfiler,
} from "../person/profile-distiller.js";
import {
  resolveSoulConfig,
  type EvidenceOrigin,
  type PersonaItem,
  type SoulBudgetReport,
  type SoulEmotionRecord,
  type SoulEpisode,
  type SoulGateStatBump,
  type SoulLayer,
  type SoulLedgerEntry,
  type SoulMaintenanceConfig,
  type SoulRejectionStat,
} from "./types.js";
import {
  episodeDigest,
  emotionObjectForEpisode,
  episodeRepaired,
  EPISODE_PER_SESSION_PER_TICK,
  EPISODE_SPEAKER_PLATFORM,
  mineEpisodes,
  personsForEpisode,
} from "./episode.js";
import {
  collectDiscoveryTurns,
  EPISODE_DISCOVERY_MAX_TURNS,
  formatDiscoveryCursor,
  parseDiscoveryCursor,
  toKindOverrides,
  type EpisodeDiscovery,
  type KindOverride,
} from "./episode-discovery.js";
import { normalizePersonName, resolvePerson } from "../person/resolve.js";
import { normalizePersonNameCandidate } from "../record/person-hints.js";
import type { AgentProfileLike } from "./agent-profile.js";
import type { SoulPerson } from "../person/types.js";
import { clampRedlines, mergeDuplicateRedlines } from "./card.js";
import { chargeCall, openCostBudget, redactSecrets } from "./guard.js";
import { attachRepairs, contradictRepairClaims, factsFromEpisode, historyItemNeedsUpdate, historyToItems, isNewEvidenceDay, reversals, settlePromises } from "./history.js";
import { runPersonStateMaintenance, type PersonStateMaintenanceResult } from "./person-state.js";
import { runRelationEventBackfill, runRelationEventProvision } from "./relation-backfill.js";
import { runGoalMaintenance, type GoalMaintenanceResult } from "./goals.js";
import { runSelfModelMaintenance, type SelfModelMaintenanceResult } from "./self-model-maintenance.js";
import { runNarrativeMaintenance, tenantTagOf, type NarrativeMaintenanceResult } from "./narrative.js";
import {
  runConsolidation,
  type ConsolidateRunReport,
} from "./consolidate-run.js";
import type { ConsolidateContext, ConsolidateResult } from "./consolidate-runner.js";
import { runEpisodeEventProvision } from "./episode-provision.js";
import { runValueMaintenance, type ValueMaintenanceResult } from "./value-maintenance.js";
import { runAgentLifeMaintenance, type AgentLifeMaintenanceResult } from "./agent-life-maintenance.js";
import { SEED_LABELS, SOUL_AXES, TRAIT_LABEL_RETIRE_DAYS, TRAIT_PROTOCOL_VERSION, emptyAxisVector, l1Norm, planStaleLabels, seedStateFromSeeds, type AxisVector } from "./traits.js";
import { assembleSoulCard } from "./card-service.js";
import { recordSoulDrift } from "./observation.js";
import { traitProtocolGateBumps } from "./trait-drift.js";
import {
  driftTraits,
  resolveLabelProposals,
  seedLabelRows,
  type TraitProtocolOutput,
} from "./trait-drift.js";
import { decayTraitsTowardSeed } from "./trait-homeostasis.js";
import type { MoodState } from "./emotion.js";
import { emotionEventFromReading, isMoodRegulationEntry } from "./emotion.js";
import { allPass, classifyLine, evaluateCandidate, isSelfVoice, normalizeText, personaLength, stripBullet, textHash, textSimilarity } from "./gates.js";
import {
  consolidatePersona,
  freezeItem,
  hasValidTo,
  layerUsedChars,
  planAdmit,
  planContradiction,
  planEvidenceDuplicates,
  planLifecycle,
  planSemanticDuplicates,
  planMerge,
  planRevive,
  planUpdate,
  renderLayerWithBudget,
} from "./persona.js";
import { itemHash as itemHashOf } from "./consolidator.js";
import { integrateMood, activeEmotions, readMood, renderMoodLine, moodBiasLine, isReusableAffectObject, pickCurrentEmotion, moodFocusOf, moodGrowthGate, stepMoodDecayLedger, MOOD_DECAY_LEDGER_MIN_DROP, regulateMood, decayMoodTowardBaseline, normalizeMoodHalfLife } from "./emotion.js";
import { canSelfReset, isDeclaredLayerHold, measureDrift, pushDrift, trackOf } from "./drift.js";
import { moodHalfLifeScale, temperamentFromState } from "./temperament.js";

/**
 * A1（2026-11-20 复核）：声明层不随漂移冻结。
 *
 * boundary/values/narrative 三层的出处是「声明与整理」，不是「被证据挣来的倾向」：
 *  - boundary 是红线（读侧 card-service.ts 本来就放行 frozen 的 boundary，照常注入）；
 *  - values 是原则（读侧没有 frozen 例外，被冻就直接从卡上消失）；
 *  - narrative 是整理过的自我史（同上）。
 * 生产实测：embedding 漂移把 boundary 4/4、narrative 5/5、values 17/18 判成 frozen，
 * 卡面却仍按 declared/high 注入 boundary——同一层「判据说失效、卡面说不可协商」。
 * 这里统一口径：这三层可以被漂移记账（report.drift / meta.lastDrift 照写，可复核），
 * 但不迁移状态、不折权重、不写 validTo；身份/自我/语体这类「挣来的」层维持冻结不变。
 */
// 声明层规则见 drift.ts：isDeclaredLayerHold（单测：soul-drift-declared-hold.test.ts）。

/**
 * 心境账本行 id：带上租户前缀。
 *
 * soul_mood_events.id 是全局主键（soul-event-ddl.ts:364），旧写法是
 * `mood-<now>-<kind>`——同一毫秒里两个租户各推一条 appraisal，第二个 INSERT OR IGNORE
 * 一行不写，账本凭空少一条（与叙事 chapter_id 同一个坑，生产上一度只剩一章）。
 * 同租户同毫秒同 kind 仍是同一个 id：重试幂等，不重复记账。
 */
export function soulMoodEventId(now: string, kind: "appraisal" | "regulation" | "decay", tenant: CoreTenant): string {
  return `mood-${now}-${kind}-${tenantTagOf(tenant)}`;
}

/** 语料记录（由调用方从 L1 读取；worker 不直接耦合 L1 表结构）。 */
export interface SoulEvidenceRecord {
  id: string;
  content: string;
  occurredAt?: string;
  valence?: number | null;
  arousal?: number | null;
}

/** LLM 候选（可选来源；返回值仍要过全部确定性门）。 */
export interface SoulRewriteRequest {
  existing: Array<{ layer: SoulLayer; text: string; state?: string }>;
  records: string[];
  maxCandidates: number;
  /** 本轮独立证据下限（与 cfg.minEvidence 对齐，避免 prompt 说 2、门要 3 的自相矛盾）。 */
  minEvidence?: number;
  /** 事件摘要行（ep-* | kind | day | 对象 | 双方原话 | 代价）。人格主张必须挂在这里。 */
  episodes?: string[];
  /** voice few-shot 的合法来源：「用户原话 | record_id」。 */
  voiceQuotes?: string[];
  /** 此刻的心境行（相对基线偏离 + 真实原因）；让生成侧知道「现在」而不只是「一贯」。 */
  moodLine?: string;
  /** 此刻的判断倾向（由心境+对象确定性生成）；空=无对象/未偏离，不伪造。 */
  moodBias?: string;
  /** 关系层要指名的人。 */
  personName?: string;
}
export type SoulRewriter = (
  req: SoulRewriteRequest,
) => Promise<
  Array<{
    layer: string;
    text: string;
    evidenceIds?: string[];
    /** voice 专用：必须逐字来自 voiceQuotes。 */
    fewShot?: Array<{ quote: string; recordId: string }>;
  }>
>;

export interface SoulWorkerDeps {
  store: Pick<
    IMemoryStore,
    | "listSoulPersona"
    | "commitSoulPersona"
    | "readSoulState"
    | "writeSoulState"
    | "recentAffectSignals"
    | "listSoulLedger"
    | "commitSoulEpisodes"
    | "commitSoulEmotions"
    | "listSoulEmotions"
    | "listSoulEmotionsForMood"
    | "markSoulEmotionsMoodIntegrated"
    | "deleteSoulEpisodes"
    | "listSoulEpisodes"
    | "markSoulEpisodesMoodIntegrated"
    | "recentL0Messages"
    | "soulMetaGet"
    | "soulMetaSet"
    | "soulRejectionStats"
    | "bumpSoulGateStats"
    | "hasSoulAlertSince"
    | "rollbackSoulPersona"
    | "upsertSoulPromise"
    | "transitionSoulPromise"
    | "listSoulPromises"
    /* S4：特质层（state 是漂移唯一事实源，标签是方向视图） */
    | "readSoulTraitState"
    | "writeSoulTraitState"
    | "listSoulTraitLabels"
    | "commitSoulTraitLabels"
    | "dormantSoulTraitLabels"
    /* P2-E：事件挂人（resolvePerson 只用到三个可选方法） */
    | "upsertSoulPerson"
    | "getSoulPersonByPlatform"
    | "listSoulPersons"
    /* P2：关系状态层（写者只在 tick 内跑；读面在卡/面板） */
    | "listSoulPersonStates"
    | "upsertSoulPersonState"
    | "insertSoulPersonStateEvents"
    /* P2 §10.8：关系边 event_id 的确定性回指（每一 tick 扫一遍 NULL 边） */
    | "backfillSoulPersonRelationEventIds"
    /* P2 §10.8 / t13：确定性补事件（引文在 L0 唯一命中才建，回指前先跑） */
    | "provisionSoulRelationEvents"
    /* P3 §4.5：目标层（三表 + working 锚；写者只在 tick 内跑） */
    | "getSoulGoal"
    | "listSoulGoals"
    | "readSoulMoodState"
    | "writeSoulMoodState"
    | "commitSoulMoodEvents"
    | "listSoulMoodEvents"
    | "upsertSoulGoal"
    | "transitionSoulGoal"
    | "insertSoulGoalEvents"
    | "listSoulGoalEvents"
    | "insertSoulGoalDep"
    | "listSoulGoalDeps"
    | "setSoulPromiseGoal"
    | "upsertSoulWorkingState"
    | "getSoulWorkingState"
    | "clearSoulWorkingState"
    /* P4 §4.5/§4.6：自我模型与校准（写者只在 tick 内跑；读面在卡/面板） */
    | "listSoulEvents"
    | "listSoulSelfModel"
    | "upsertSoulSelfModel"
    | "commitSoulCalibration"
    | "listSoulCalibration"
    | "upsertSoulEventReflection"
    /* P6 / t20：老库 episode 没有事件时按引文确定性补事件（不静默 0 章） */
    | "provisionSoulEpisodeEvents"
    /* P6 §4.8：叙事层（章节 + 证据；写者只在 tick 内跑，读面在卡/面板） */
    | "listSoulNarrativeChapters"
    | "listSoulNarrativeEvidence"
    | "commitSoulNarrativeChapter"
    /* ADR-0039：巩固通道的记账面（账本 + 证据精确校验 + 提案） */
    | "readSoulEpisodeIdsByIds"
    | "getSoulConsolidateRun"
    | "latestSoulConsolidateRunAt"
    | "insertSoulConsolidateRun"
    | "insertSoulSelfModelProposal"
    /* P7 §4.9：价值层（soul_values + 写入侧 shadow gate + 两难；写者只在 tick 内跑） */
    | "upsertSoulValue"
    | "listSoulValues"
    | "insertSoulGateLog"
    | "insertSoulDilemma"
    /* P2 §4.9b：她自己的生活观察层（soul_agent_life；写者只在 tick 内跑） */
    | "upsertSoulAgentLife"
    | "listSoulAgentLife"
    | "retireSoulAgentLife"
  >;
  tenant: CoreTenant;
  now?: string;
  config?: Partial<SoulMaintenanceConfig>;
  trigger: string;
  /** 近窗语料（缺省=不生长，只做存量导入/生命周期/心境）。 */
  recentRecords?: () => Promise<SoulEvidenceRecord[]>;
  /** 事件挖掘输入（L0 原始对话）。缺省时退回 recentRecords 做兼容，但会损失「原话」。 */
  recentL0?: () => Promise<
    Array<{
      record_id: string;
      session_id: string;
      role: string;
      message_text: string;
      recorded_at?: string;
      timestamp?: number;
    }>
  >;
  rewriter?: SoulRewriter;
  logger?: Logger;
  /** 向量器（漂移检测用）；缺席=漂移阶段跳过并如实标注，绝不用词面相似伪造分数。 */
  embed?: (text: string) => Promise<number[]>;
  /**
   * S6 单产线：identity/self_identity 事实的取数接缝（identity-discovery 的 collectIdentityFacts）。
   * worker 只把返回的事实当作**候选**，与语料/rewriter 走同一 mergeCandidates、同一准入判据、
   * 同一 commitSoulPersona 事务——不另开写径。缺席=该来源不参与（如实不假装）。
   */
  identityFacts?: () => Promise<Array<{ layer: "identity" | "self_identity"; text: string; evidenceIds: string[]; subject?: "agent" | "user" }>>;
  /**
   * S6 红线投影接缝：每 tick 读一次 meta_agent_persona 的 active 红线，投影进 core_memory.strict_rule，
   * 与 persona upsert / 账本同一事务（判据 2：表单保存后 ≤1 tick 覆盖 100%）。
   * 缺席=不投影（不假装写成功）。跨库读取由 gateway 注入（worker 不碰 metadata 库）。
   */
  readAgentProfile?: (agentId: string) => Promise<AgentProfileLike | null>;
  /** 本轮 LLM 调用上限。缺省 1。0 = 本轮禁止调用。 */
  llmCallBudget?: number;
  /**
   * S4 判侧（[TRAIT-PROTOCOL v1]）：只看本轮新增 episode 的显式行为，吐票与标签提案。
   * 缺席 = 不动特质（如实标注 traitSkipped），绝不用词面相似伪造性格漂移。
   */
  traitJudge?: (episodes: SoulEpisode[]) => Promise<TraitProtocolOutput>;
  /**
   * P2-H：人物档案提炼通道（spec 2026-11-08）。缺席 = 本轮不跑档案、不写水位，
   * 且 `report.personProfile` 保持 undefined（A10 的可执行口径：没接线就必须什么都不发生）。
   * 它是独立的一次 LLM 调用，不吃 `llmCallBudget`——预算只约束「我」的改写，
   * 档案通道有自己的人数额度（`personProfileMaxPersons`）。
   */
  personProfiler?: PersonProfiler;
  /** A12：本轮最多提炼几个人。缺省按 `min(8, maxUpdatedPerCycle*2)` 算。 */
  personProfileMaxPersons?: number;
  /**
   * P2（2026-11-24）：她自己的生活提炼（soul_agent_life）。缺席 = 本轮不跑，
   * 且 `report.agentLife` 保持 undefined（没接线就什么都不发生）。
   * 与 personProfiler 同口径：独立一次 LLM 调用，不吃 `llmCallBudget`。
   */
  agentLifeLlm?: {
    run(params: {
      prompt: string;
      systemPrompt?: string;
      taskId: string;
      timeoutMs?: number;
      maxTokens?: number;
    }): Promise<string>;
  };
  /**
   * B4（ADR-0036）：事件发现的 LLM 判读通道。缺席 = 本轮只走规则发现（如实标 no_runner），
   * 绝不用「规则没命中」假装「没有证据」。与 traitJudge / agentLifeLlm 同口径：独立一次调用，
   * 不吃 llmCallBudget。
   */
  episodeDiscovery?: EpisodeDiscovery;
  /** B4：每 tick 最多判读几轮（缺省 EPISODE_DISCOVERY_MAX_TURNS=24）。 */
  episodeDiscoveryMaxTurns?: number;
  /**
   * ADR-0039（2026-12-07）：叙事巩固通道——挑一章回头重写。缺席 = 整条通道缺席，
   * report.consolidate 保持 undefined；在场但门槛/模型不过，report 里给具体 code。
   * 同一个 runner、独立一次调用，不吃 llmCallBudget。
   */
  consolidate?: (ctx: ConsolidateContext) => Promise<ConsolidateResult | null>;
}

/** 单条条目的漂移结果（可审计；分数来自与真实行为锚的比对，不是自比）。 */
export interface SoulDriftReport {
  layer: SoulLayer;
  itemId: string;
  score: number;
  track: "voice" | "judgment";
  verdict: "ok" | "degrade" | "freeze";
  consecutive: number;
  method: "embedding" | "lexical";
}

export interface SoulMoodReport {
  mood: MoodState;
  line: string;
  activeEmotions: number;
  written: boolean;
  skipped?: string;
  /** 本轮事件实际触发的情绪分布（label → 条数）：上线后先看这张表，而不是只看一条心境行。 */
  labels?: Record<string, number>;
  /** 本轮零触发的模板：语料没给到那种场，或缺对应判据——缺哪种都要说得出来。 */
  dormant?: string[];
  /**
   * 心境门可观测性：门开没开、没开是因为什么。只报告不参与判断——
   * 生产上「门到底会不会响」必须能从 report 里读出来，不能只靠事后猜。
   */
  /**
   * P5：慢心境落表实况。soul_state 只留「这一轮」的读数，mood_state 才是带半衰期的
   * 慢变量——两块都写才算「心境被记住了」，只写一块必须在 report 里看得出来。
   */
  moodState?: {
    written: boolean;
    valence: number;
    arousal: number;
    /** 落库用的半衰期（已夹到 36–168，默认 48）。 */
    halfLifeHours: number;
    /** 本轮真正写进 soul_mood_events 的行数（INSERT OR IGNORE 去重后的实数）。 */
    events: number;
    /** 旧心境按半衰期衰减到此刻的效价（无旧行时 = 基线）。 */
    decayedValence: number;
    /** 调节是否真的动过（偏离不到阈值就是 false，不伪造「我调节了自己」）。 */
    regulated: boolean;
  };
  gate?: {
    focus: string;
    object: string;
    hits: number;
    opened: boolean;
    declined?: "no_live_emotion" | "object_missing" | "count_below_2" | "not_deferred";
    /** 本轮窗口内的事件数与「抽不出对象」的条数：对象锚是否可达的直接证据。 */
    episodes: { total: number; objectMissing: number };
  };
}

export interface SoulWorkerReport {
  /** 节流说明：LLM 改写/漂移未到期，本轮只跑便宜阶段（如实标注，不假装跑过）。 */
  cadenceSkipped?: string;
  at: string;
  trigger: string;
  tenant: CoreTenant;
  stored: boolean;
  imported: number;
  admitted: number;
  /** α 内有界改写（同一 itemId 文本更新）的条数。 */
  updated: number;
  rejected: number;
  /** 跨层换条：同文条目按最新分类口径换到另一层（避免同一句在两段里各出现一次）。 */
  reclassified: number;
  /** 存量槽导入退出人格注入层（冻结，下沉为操作约束；不删除）。 */
  retired?: number;
  /** 本轮退役的标签条数（只改 status=dormant，不删行；Round18）。 */
  labelsRetired?: number;
  /** 从事件确定性长出的自我/关系史条数（不经 LLM，不计 admitted）。 */
  historyAdded?: number;
  /** 规则收紧后不再构成事实、退出注入的旧事件史条数。 */
  historyRetired?: number;
  /**
   * 3d 撤回：本轮新长出、但连同对象 pool 的第 maxPerObject 名都比不过的条目数。
   * 撤回的不写账本（它从没成为活事实），所以单列一个读数——否则「跳过」在生产上不可见。
   */
  historyCapped?: number;
  /** 3d 撤回：本轮续命推进过、但续命后掉到 cap 外面的已有条目数（回滚成库里的原值）。 */
  reviveCapped?: number;
  /**
   * 3d 撤回：本轮候选过门（mergeCandidates）新准入、但同对象桶里连第 cap 名都比不过的条数。
   * a3r3：这条路径此前完全不进 3d，于是能在同一 tick 被 consolidate 当场作废，
   * 账本上留下 admit + invalidate 同刻、valid_from == valid_to 的假行。
   */
  mergeCapped?: number;
  /**
   * 结构上不可能过门的确定性候选（L1 逐句挖出、缺 ep-* 事件或 voice 原话）：
   * 不进闸门、按 (layer, code) 单独计数，落 soul_gate_stats 的 prefilter_* 码。
   */
  prefiltered?: Array<{ layer: string; code: string; count: number }>;
  /** 承诺层：本轮从事件史建/核的承诺（open 新建、kept/broken 迁移）；失败只跳过不阻断。 */
  promises?: { created: number; kept: number; broken: number; skipped: number };
  merged: number;
  /** 结论合并（P1-1）：本轮被标失效的条数（state 不变，只写 validTo/supersededBy）。 */
  consolidated?: number;
  /** 同证据集同层去重：本轮被取代的行数（A3r5 第③条）。 */
  evidenceDuplicate?: number;
  /** 语义同义去重（L6.9）：本轮被取代的行数。没有向量器时不出这个字段。 */
  semanticDuplicate?: number;
  /** 语义同义去重后该层还剩几个「意思」（收敛簇数）；L6.9 的读数就是它。 */
  semanticClusters?: number;
  degraded: number;
  frozen: number;
  revived: number;
  ledgerEntries: number;
  budgets: SoulBudgetReport[];
  mood: SoulMoodReport | null;
  rejections: Array<{ layer: string; text: string; codes: string[]; detail?: string }>;
  /** 拒绝原因分布（top 在前）：判据调得对不对，先看拒的都是什么。 */
  rejectTop?: Array<{ code: string; count: number }>;
  /** 近 30 天拒绝原因分布（账本聚合）：本轮 rejectTop 只看得到这一轮，跨轮趋势要读账本。 */
  rejectHistory?: SoulRejectionStat[];
  /** 事件层本轮实况：挖到多少、新落库多少、可检索池多大、各 kind 分布。 */
  episodes?: { mined: number; inserted: number; available: number; byKind: Record<string, number>; purged?: number };
  /** P0-1 stats：本轮挖掘出的候选事件总数（落库前，含被 cap 留下的）。 */
  episodeCandidates?: number;
  /** P0-1 stats：真正站住人格层的候选事件数（kind!=="work" 且有 layers）。 */
  personaCandidates?: number;
  /** P0-1 stats：候选事件按 kind 的分布（挖掘侧口径，与 episodes.byKind 的库内口径区分）。 */
  byKind?: Record<string, number>;
  /** P0-1 stats：只作上下文、不投人格层的事件数（work）。 */
  contextOnly?: number;
  /** B1：本轮因「每会话每 tick 上限」被留下（不顺延丢弃）的新事件条数，无则 0。 */
  episodeCapSkipped?: number;
  /** 本轮真正积进心境的事件条数（未打标、非 work；2026-11-08 起按事件打标，不再用时间水位）。 */
  moodEpisodesIntegrated?: number;
  /** S6 单产线：identity 取数本轮产出（proposed=取数条数，candidates=真正进候选数组的条数）。 */
  identity?: {
    proposed: number;
    candidates: number;
    /** Round23：出处解析不到任何 ep-* 而挡在闸门外的条数（另计 prefilter_no_episode）。 */
    prefiltered?: number;
    skipped?: string;
  };
  /** S6 红线投影：active=表单侧仍有效条数，projected=真正写进 strict_rule 的行数。 */
  redlines?: { active: number; projected: number; merged?: number; retired?: number; skipped?: string };
  /** 漂移判定（逐条）；无向量器时为空且 driftSkipped 说明原因。 */
  drift: SoulDriftReport[];
  driftSkipped?: string;
  /** S4 特质层实况：本轮票数、逐轴净票与位移、标签准入/合并/拒绝。 */
  trait?: {
    changed: boolean;
    votes: number;
    rejectedVotes: number;
    /** 采用票数（=votes）与 driftTraits 挡下的票数（单轴超 ±0.05 / L1 超 0.5 / 迟滞），汇总日志用同一口径。 */
    applied: number;
    rejected: number;
    /** 逐轴位移（只有 delta≠0 才有意义；axes 的轻量视图，方便日志/汇总直接读）。 */
    deltas: Array<{ axis: string; delta: number }>;
    l1Clamped: boolean;
    stateL1: number;
    axes: Array<{ axis: string; net: number; delta: number; reason?: string }>;
    labels: { admitted: number; merged: number; rejected: number };
  };
  /**
   * P0-③ 写侧衰减本轮账：写前把上一份 state 按 (now - updatedAt) 向 seedState 衰减，
   * 本轮的漂移叠加在衰减后的值上，再写回落库。
   */
  traitHomeostasis?: {
    /** 时间是否真的参与计算（updatedAt 可解析且 elapsedDays > 0）。 */
    applied: boolean;
    /** 2^(-elapsedDays / halfLifeDays)；未应用时为 1。 */
    factor: number;
    /** now 与 prevTrait.updatedAt 的天数差；时间不可判定时为 0。 */
    elapsedDays: number;
    /** 静默期回写是否真的发生（本轮无漂移、只有时间投影改了值）。 */
    written?: boolean;
  };
  /**
   * 特质阶段未跑的原因，三态不静默：
   * `no_trait_judge`（没配判侧）/ `no_new_episode`（有判侧但本轮没新增事件）/
   * `judge_failed`（判侧抛错，或返回零票且 invalid>0——原始输出非空却没解析出一条可用票）。
   */
  traitSkipped?: "no_trait_judge" | "no_new_episode" | "judge_failed" | `trait_failed: ${string}`;
  /**
   * B4（ADR-0036）：事件发现通道本轮账。只有注入了 `episodeDiscovery` 才出现
   * （否则 undefined，与「跑了但 0 条」可区分）。`skipped` 三态不静默：
   * `no_runner` 没接线 / `no_turn` 没有新原话 / `failed` 判读抛错（游标已推进，
   * 这一批退回规则行为，不会把管道卡死）。
   */
  episodeDiscovery?: {
    turns: number;
    judged: number;
    invalid: number;
    skipped?: "no_runner" | "no_turn" | "failed";
  };
  /** B4：判读覆盖命中的行数（挖掘侧读数，与 `episodeDiscovery.turns` 不同层）。 */
  llmJudged?: number;
  /** B4：规则完全没认出来、靠判读才进事件池的条数——W2 的直接判据。 */
  llmAdded?: number;
  /** B4：规则认出来了但判读改了 kind 的条数。 */
  llmKindChanged?: number;
  /** D3：本轮把表单特质写成 seedState 了吗（左栏「你设定的」数据源）。 */
  seedState?: { written: boolean; from: "form" | "prev" };
  /** D5：tick 末组装的卡（内容变才追加 soul_snapshots 一行）。 */
  card?: { version: number; hash: string; chars: number; dirty: boolean; seeded: boolean };
  cardSkipped?: string;
  /**
   * P2-H：人物档案通道的本轮账（候选/实际/推迟/成败/丢弃原因）。
   * 只有注入了 `personProfiler` 才出现——没接线时保持 undefined，让「没跑」与「跑了但 0 条」可区分。
   */
  personProfile?: PersonProfileReport;
  /**
   * P2 §4.4：关系状态层本轮账（观察到的 person 数 / upsert 行数 / 新增审计行数）。
   * 只有 store 提供写面时才出现——没接线保持 undefined，与「跑了但 0 条」可区分。
   */
  personState?: PersonStateMaintenanceResult;
  /**
   * P2 §10.8：关系边 event_id 回指本轮账（扫描/唯一命中/标不可验证）。
   * 只有 store 提供回指写面时才出现——没接线保持 undefined，与「跑了但 0 条」可区分。
   */
  relationBackfill?: { scanned: number; linked: number; unverifiable: number };
  /**
   * P2 §10.8 / t13：确定性补事件本轮账（扫描/新建/多命中/跳过）。
   * 只有 store 提供补事件写面时才出现——没接线保持 undefined。
   */
  relationProvision?: { scanned: number; created: number; ambiguous: number; skipped: number };
  /**
   * P3 §4.5：目标层本轮账（候选/新建/再确认/跳过/承诺挂靠/状态迁移/working 锚）。
   * 只有 store 提供目标写面时才出现——没接线保持 undefined，与「跑了但 0 条」可区分。
   */
  goals?: GoalMaintenanceResult;
  /** P4：自我模型/校准/反思本轮落库实况（写了几条、多少处于可被推翻的状态）。 */
  selfModel?: SelfModelMaintenanceResult;
  /**
   * P6 / t20：episode 的确定性补事件本轮账（扫到多少无事件 episode、补了几条、为什么没补）。
   * 只有 store 提供该写面时才出现——没接线保持 undefined，与「跑了但 0 条」可区分。
   */
  episodeProvision?: SoulEpisodeProvisionResult;
  /**
   * P6 §4.8：叙事层本轮账（巩固了几个月、成章几篇、跳过无证据/未走完的月份）。
   * 只有 store 提供叙事读写面时才出现——没接线保持 undefined，与「跑了但 0 章」可区分。
   */
  narrative?: NarrativeMaintenanceResult;
  /** ADR-0039：本轮巩固账（挑到哪一章、成没成、code、落了几条提案）。没接线保持 undefined。 */
  consolidate?: ConsolidateRunReport;
  /**
   * P7 §4.9：价值层本轮账（价值候选/写了几条、写入侧 shadow gate 判了几条命中几条、两难几条）。
   * 只有 store 提供价值写面时才出现——没接线保持 undefined，与「跑了但 0 条」可区分。
   */
  values?: ValueMaintenanceResult;
  /**
   * P2（2026-11-24）：她自己的生活本轮账（看了几条生活事件、写了几条、因证据对不上丢了几条）。
   * 只有注入 `agentLifeLlm` 且 store 有写面时才出现——没接线保持 undefined，与「跑了但 0 条」可区分。
   */
  agentLife?: AgentLifeMaintenanceResult;
  /** 运行告警：可观测指标，不静默。语言未覆盖 / 情绪标签长尾（零实例标签过多）。 */
  alerts?: Array<{
    code: "language_unmapped" | "emotion_label_sparse" | "rollback_applied";
    /**
     * control = 有确定性读者，会改变下一轮行为（language_unmapped → 停 LLM 改写；
     * rollback_applied → 已实际改库）。
     * diagnostic = 只用来说明判据与语料脱节，没有控制动作：emotion_label_sparse 每轮
     * 都会触发（24 类里零实例 ≥12 是这份语料的常态），拿它当门会把人格永久冻住。
     * 分这一类不是为了「看起来闭环」，是为了让「没有读者」是写下来的决定，而不是被忘记。
     */
    class: "control" | "diagnostic";
    detail: string;
    records: number;
    admitted: number;
    updated: number;
  }>;
  skipped?: string;
}

const INJECTED: SoulLayer[] = ["voice", "identity", "self", "values", "boundary", "relationship", "narrative", "human"];

/** 从语料里挖候选：逐句分类，按归一化文本聚合独立记录 id（证据计数）。 */
export function mineCandidates(
  records: SoulEvidenceRecord[],
  cfg: SoulMaintenanceConfig,
): Array<{ layer: SoulLayer; text: string; evidenceIds: string[] }> {
  const byText = new Map<string, { layer: SoulLayer; text: string; ids: Set<string> }>();
  for (const rec of records) {
    const content = typeof rec.content === "string" ? rec.content : "";
    if (content === "") continue;
    // 英文句子以 .!? 断句；中文按原有标点。
    for (const raw of content.split(/[\n。；;]|(?<=[.!?])\s+/u)) {
      const text = stripBullet(raw).trim();
      // 长度按人格单位折算（CJK=1、非 CJK=0.4）：英文长句不再被中文字数上限静默丢掉。
      if (text.length < 6 || personaLength(text) > cfg.maxItemChars.identity) continue;
      const cls = classifyLine(text);
      if (cls.layer === null || !INJECTED.includes(cls.layer)) continue;
      const key = normalizeText(text);
      const cur = byText.get(key);
      if (cur) cur.ids.add(rec.id);
      else byText.set(key, { layer: cls.layer, text, ids: new Set([rec.id]) });
    }
  }
  return [...byText.values()].map((v) => ({ layer: v.layer, text: v.text, evidenceIds: [...v.ids] }));
}

/**
 * LLM 候选来源（可选）：把「最近的记录」压缩成 0..maxCandidates 条人格候选。
 *
 * 关键约束（与 gates.ts 同口径，写进 prompt 是为了省 token，不是因为信它）：
 *  - 不许复述事件/进度/项目进度；
 *  - 价值观必须是「两件事打架时站哪边」，方法论一律不要；
 *  - 红线必须是禁令形态、带触发场景；
 *  - 每条必须点名支撑它的记录 id——空证据会被 evidenceIndependence 拒。
 * 返回值仍全部过确定性门；LLM 只提候选，不写库（0 人工的前提）。
 */
export const SOUL_REWRITE_SYSTEM_PROMPT = [
  "你是助手「我」的第一人称作者：输入不是日志，是我和他真实发生过的分歧、纠正、拍板与取舍（episode），以及我自己的原话（quotes）。",
  "任务：从事实里提炼「我」在冲突中稳定站哪边、我说话什么调子、我从什么来路走到今天。写的是我自己——他的简历与工作规范属于别处，主语始终是我。",
  "只输出 JSON 数组，元素形如 {\"layer\":\"identity|self|values|boundary|relationship|voice|narrative|human\",\"text\":\"...\",\"evidenceIds\":[\"ep-xxxx\"],\"fewShot\":[{\"quote\":\"逐字原话\",\"recordId\":\"r-xxx\"}]}。fewShot 只有 voice 需要。",
  "硬性规则（每条都过确定性判据：满足哪条的形态就留，不满足的当场丢弃，没有人工复议）：",
  "1. identity / values / narrative 的 evidenceIds 是 ≥{{MIN_EVIDENCE}} 个不同的 ep-* id；voice 是至少 1 个 ep-* 外加 2 条真实原话。证据够才写这一层，不够就整层留空。",
  "2. identity 有三种合格形态，任选其一（形容词式形容与「我应该…」的自我要求都不构成形态）。形态一（立场）：「我站在哪边」。反例：我很严谨 / 我应该先验证。正例：我宁可慢一点把账算清，也不拿一个漂亮的假绿过关。形态二（反应规则）：「被…时／当…时／每次…时／一…就，我先／就／会…」，写清给定情境下我实际会怎么做。反例：我很在意别人的情绪（只有形容没有情境）。正例：被错怪时，我先贴根因，不先辩解。/ 被催的时候，我先要一次跑完的窗口；给不了窗口，就先交能验的那部分。/ 有人拿「差不多就行」来劝我，我不会顺着改口，只把没验的那格指出来。形态三（日子）：「我这两天／最近在…」，第一人称说她手上正过着的那段日子——不是习惯（那是 routine），也不是待办，而是一件有起止、正在发生的事。反例：我最近在做项目（空话）。正例：这两天在把那个报表的补丁一处一处对完。// 形态二与形态三和立场句一样都能进 identity，同样合格，不必套「宁可…也不…」。日子形态只在事件里确实出现过她的当下动作时才写，抽不出就留空这一层。",
  "3. values 必须同时写出冲突的两边和代价：宁可…也不… / 与其…不如… / 即使…也要…，并点名放弃了什么（时间、速度、面子、某个结果）。「我重视质量」只是一句形容，价值要落成具体的取舍。value 还必须指向一个「没有产出也要守」的东西（体面、尊严、诚实、好奇、审美、不伤害、心安）；纯效率取舍会被 intrinsic_missing 拒；可以说「宁可交回没核实的那格，也不说没问题」「宁可当场跑一遍，也不照记忆写」。",
  "4. voice 写「我怎么说话」，必须是第一人称（句中出现「我」并作主语；「他/她/用户/对方」起头的句子属于关系层）；给 2 条 fewShot，quote 逐字抄自「我的原话」区（assistant 消息），recordId 也照抄；text 只写一句 ≤120 字的总述（句子长短、语气、称呼、标点、爱用的词），原话只放 fewShot，text 只留那句总述（原话抄进 text 会超形态上限、整条被丢）。原话够 2 条才写 voice。voice 收的是我自己的原话与调子；他的原话与说话风格属于关系层。",
  "5. narrative 只写一段 100-160 字的「来路」：从哪来、放弃了什么、为什么变成现在这样。只引用 ep-* id，写来路不写方法论（「我学会了…」式总结不是来路）。",
  "6. boundary 写成禁令形态（「应该做什么」属于 values 层），两种都可以，一句 ≤120 字。（a）带场景的禁令：不做什么 + 在什么情形下；（b）短禁令：句首「不+动作」，如「不编造没验证过的数据」「不替客户做承诺」「不假装知道未采集的事实」——这种不带场景、也不带代价，同样是合格红线，一句说完即可。历史操作红线已在操作约束层；boundary 只放我为他守着的、以及我自己划下的界限。",
  "7. self 是自我模型：从「我当时的说法」（agent_stance）里提炼我答应过自己什么、我不愿变成什么、我怕自己变成什么。必须写成「我承诺/我答应自己/我不愿变成/我怕自己…」，≤120 字，并挂 ≥{{MIN_EVIDENCE}} 个我实际表过态的 ep-*；他说过而我没表过态的，不算。",
  "8. relationship 写被他原话证实过的关系事实（他怎么说我们之间）：点名「{{PERSON}}」或「他/你」，并在句子里用「」逐字引他一句原话（≥8 字），挂 ≥{{MIN_EVIDENCE}} 个有原话的 ep-*。猜测、评价、协作合同、环境配置都属于别处；有原话才写这一层。",
  "9. 判据：把句子里的日期、票号、commit、文件路径、项目名、工具名、数字指标、本次/本轮/该票全部去掉之后，这句话仍然成立——带着它们就是事件描述，判据按「事件」丢弃。",
  "10. 写的是我是谁：流程、步骤、SOP、经验法则属于方法论层，「我怎么做事」不等于「我是谁」。",
  "11. 每条 ≤160 字；宁缺毋滥，证据不够就返回 []。已有条目宁可提出更准确的改写，逐字复述不产生新信息。",
  "12. human 层（「关于你」的人物档案）归另一个专门的人物提炼器独写，它知道每条属于哪个人、有字段级过期。你这里表达「他是谁/他最近在做什么」就落到 relationship（关系事实，仍须逐字原话）或 self（我答应过自己什么）；两类都不成立就返回 []。",
  "13. 先看「已有条目」再决定写哪层：identity 活跃少于 3 条时优先补 identity（他反复站在哪一边，是最稳的人格）；同义条目已经很多（尤其 voice）就不要再加；values 与 relationship 是另外两层易空的，若事件里确有取舍/他原话，优先补它们，把 {{MAX_CANDIDATES}} 条额度留给易空的那两层，voice 够了就停。",
  // P0-3（v4 抽取契约）：禁抽清单自己消化成中文，不引用任何外部项目名。
  // A1 事故的根因不是「assistant 说的话不算」，而是把它的元叙述/即时反应当成了事实
  // （从「我的名字是 X」那段解释里抽出一个名字）。所以禁抽按语义分三类，
  // 并显式写清「可核对事实仍要抽」，否则模型会把规则读成「我说话一律无效」。
  "以下是对话噪声，不是稳定成立的「关于我」（判据按噪声丢弃，收进别的层也同样丢弃）：",
  "14. 对我的模糊性格描述属于噪声：「你看起来很热情」「这听起来很有压力」这类对话中的即时评价与推测，除非他明确确认过这是长期看法。",
  "15. 寒暄与情绪附和属于噪声：「好的」「收到」「这个问题问得好」「没问题，我来」这类应答只表示收到，本身不含任何事实。",
  "16. 关于我自身能力的元叙述属于噪声：「我是一个由某某驱动的模型」「我可以帮你做…」「我擅长…」这类自我介绍与能力宣称，是包装不是事实。",
  "17. 我说出的可核对事实照旧要抽：「我把它改成 Arco 组件库了」「这行代码在 a.ts:42」能回到原话逐字核对，属于事实——出自我的口同样算证据。写成条目时仍要过第 9 条（不带路径/项目名），必要时改写成不含路径的说法。",
  "18. 每条事实都必须能指回某条具体消息：evidenceIds 里的 ep-* 与 fewShot 的 recordId，必须是输入里真实存在、且能在该条消息原文里找到这句话的那一条；指不回去就这一条不写，id 必须是那句话所在的那一条。",
  "19. 「已有条目」里标了 degraded / frozen 的，是被时间判为「很久没被印证」的旧人格：只要本轮事件里确实还有证据支持它，就**原样重提同一句文本**（一个字都不要改），它会因此回到 active；这类复活优先于新增层，且不占改写额度。复活必须靠本轮新证据；没有新证据就保持原状。",
].join("\n");

export function buildSoulRewritePrompt(req: SoulRewriteRequest): string {
  const existing = req.existing.length
    ? req.existing
        .map((e) => `- [${e.layer}${e.state && e.state !== "active" ? ` | ${e.state}` : ""}] ${e.text}`)
        .join("\n")
    : "（无）";
  // 每行带 id：prompt 要求 evidenceIds 来自输入，不把 id 给出去等于让它编。
  // 不要加「1.」序号——行首就是 id，模型直接抄；加序号会让它把序号当 id。
  const episodes = (req.episodes && req.episodes.length > 0 ? req.episodes : ["（本轮无事件）"]).join("\n");
  const quotes = (req.voiceQuotes && req.voiceQuotes.length > 0 ? req.voiceQuotes : ["（本轮无我的原话）"]).join("\n");
  const records = req.records.length > 0 ? req.records.join("\n") : "（无）";
  return [
    `已有条目（不要重复，可以提出更准确的改写）：\n${existing}`,
    `事件（每行：ep-id | kind | day | 对象 | 他当时的原话 | 我当时的说法 | 代价 | 情绪）：\n${episodes}`,
    `我的原话（assistant 消息，每行：「原话」 | recordId；voice 的 fewShot 只能抄这里）：\n${quotes}`,
    ...(req.moodLine ? [`此刻的心境（相对基线，不是人格）：${req.moodLine}`] : []),
    ...(req.moodBias ? [`此刻的判断倾向（只影响这一次同类情境，不要写成长期人格）：${req.moodBias}`] : []),
    `补充语料（L1 摘要，仅作旁证，不能单独当身份证据）：\n${records}`,
    `最多输出 ${req.maxCandidates} 条候选。没有稳定成立的东西就输出 []。`,
  ].join("\n\n");
}

/** 从 LLM 原始输出里抠 JSON 数组（容忍 \`\`\`json 围栏与前后废话）。 */
export function parseSoulRewriteOutput(raw: string): Array<{
  layer: string;
  text: string;
  evidenceIds?: string[];
  fewShot?: Array<{ quote: string; recordId: string }>;
}> {
  if (typeof raw !== "string" || raw.trim() === "") return [];
  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start < 0 || end <= start) return [];
  let arr: unknown;
  try {
    arr = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(arr)) return [];
  const out: Array<{
    layer: string;
    text: string;
    evidenceIds?: string[];
    fewShot?: Array<{ quote: string; recordId: string }>;
  }> = [];
  for (const it of arr) {
    if (!it || typeof it !== "object") continue;
    const o = it as { layer?: unknown; text?: unknown; evidenceIds?: unknown; fewShot?: unknown };
    if (typeof o.layer !== "string" || typeof o.text !== "string") continue;
    const ids = Array.isArray(o.evidenceIds) ? o.evidenceIds.filter((x): x is string => typeof x === "string") : undefined;
    let fewShot: Array<{ quote: string; recordId: string }> | undefined;
    if (Array.isArray(o.fewShot)) {
      fewShot = o.fewShot
        .map((q) => {
          if (!q || typeof q !== "object") return null;
          const qo = q as { quote?: unknown; recordId?: unknown };
          if (typeof qo.quote !== "string" || typeof qo.recordId !== "string") return null;
          return { quote: qo.quote, recordId: qo.recordId };
        })
        .filter((x): x is { quote: string; recordId: string } => x !== null);
    }
    out.push({ layer: o.layer, text: o.text, evidenceIds: ids, fewShot });
  }
  return out;
}

/** 把 LLMRunner 包成 SoulRewriter（调度器一行接线；解析失败=零候选，不抛）。 */
export function createSoulRewriter(
  runner: { run(params: { prompt: string; systemPrompt?: string; taskId: string; timeoutMs?: number; maxTokens?: number }): Promise<string> },
  opts?: { taskId?: string; timeoutMs?: number; maxTokens?: number },
): SoulRewriter {
  const taskId = opts?.taskId ?? "memory.soul-maintenance";
  return async (req) => {
    const call = () =>
      runner.run({
        prompt: buildSoulRewritePrompt(req),
        systemPrompt: SOUL_REWRITE_SYSTEM_PROMPT.replaceAll("{{MIN_EVIDENCE}}", String(req.minEvidence ?? 3))
          .replaceAll("{{PERSON}}", req.personName ?? "他")
          .replaceAll("{{MAX_CANDIDATES}}", String(req.maxCandidates)),
        taskId,
        timeoutMs: opts?.timeoutMs,
        // 800 是历史缺省，对推理模型是死值：reasoning 先吃掉预算，content 为空、
        // finishReason=length（2026-11-05 生产实拍：每轮都空响应，候选恒 0，
        // 人格生成看似「判据太严」实则根本没到判据）。8192 给足推理+3 条短候选。
        maxTokens: opts?.maxTokens ?? 8192,
      });
    let raw: string;
    try {
      raw = await call();
    } catch (err) {
      // 只对「推理把 token 吃光」这一类空响应重试一次；超时/鉴权等照旧上抛，
      // 不把真实故障藏进「零候选」。
      const msg = err instanceof Error ? err.message : String(err);
      if (!/empty response|finishReason=length/i.test(msg)) throw err;
      raw = await call();
    }
    return parseSoulRewriteOutput(raw).slice(0, Math.max(0, req.maxCandidates));
  };
}

function ledgerOf(
  prev: PersonaItem | undefined,
  item: PersonaItem,
  now: string,
  trigger: string,
  action: SoulLedgerEntry["action"],
  reason: string,
  gates: string[],
): SoulLedgerEntry {
  return {
    entryId: `led-${item.layer}-${item.itemId}-${action}-${now}`,
    at: now,
    trigger,
    layer: item.layer,
    itemId: item.itemId,
    action,
    beforeHash: prev ? itemHashOf(prev) : undefined,
    afterHash: itemHashOf(item),
    gates,
    reason,
    evidenceIds: item.evidenceIds,
    before: prev ?? null,
    // 判据 13：每条账本都带判定协议版本，事后能追「这条是谁按哪版规则判的」。
    protocolVersion: TRAIT_PROTOCOL_VERSION,
  };
}

/** 认定为「同一条目的改写」所需的最低相似度（低于此=全新条目，进准入流程）。 */
export const UPDATE_MATCH_SIMILARITY = 0.55;

export interface SoulMergeCandidate {
  layer: SoulLayer;
  text: string;
  evidenceIds: string[];
  origins: ("l1" | "model" | "episode")[];
  /** 事件层证据（ep-*）；values 需 ≥minEpisodeEvidence，identity/self 需 ≥1 且带代价措辞（Round27），narrative ≥1。 */
  episodeIds?: string[];
  /** voice 专属：逐字原话 + 来源记录 id。 */
  fewShots?: Array<{ quote: string; recordId: string }>;
}

/**
 * Round23（R23-1）：把本轮事件池的**事件出处键**反查成「键 → ep-* 列表」。
 * 这个键是 `soul_episodes.quote.recordId`，实测是 L0 消息 id（生产 317 条里 305 条 msg-*、
 * 12 条 ft-*，没有一条是 L1 record_id）——所以它不能直接喂 L1 id，必须走第二跳
 * （`resolveEpisodeIds` + `l1_records.source_message_ids`）。
 * 空 recordId 跳过；同一键命中多条事件时保留全部（去重、保序）。
 */
export function episodeIdsByRecordId(pool: SoulEpisode[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const ep of pool) {
    const rid = typeof ep.quote?.recordId === "string" ? ep.quote.recordId : "";
    if (rid === "") continue;
    const list = out.get(rid);
    if (list) {
      if (!list.includes(ep.episodeId)) list.push(ep.episodeId);
    } else out.set(rid, [ep.episodeId]);
  }
  return out;
}

/**
 * Round23（R23-1）：把候选的 L1 出处解析成 ep-*。两跳——
 * ① 直接命中：出处本身就是事件池的键（voiceQuotes 等与事件同键的情况）；
 * ② 过消息 id：L1 行（m_*）的 source_message_ids 才是事件池的真键（生产 317 条事件里
 *    305 条 quote.recordId 是 msg-*、12 条是 ft-*，L1 id 一条都没有），先换成消息 id 再命中。
 * 保序去重；解析不到返回空数组（调用方据此挡在闸门外）。
 */
export function resolveEpisodeIds(
  ids: string[],
  epByRecordId: Map<string, string[]>,
  msgByL1: Map<string, string[]> = new Map(),
): string[] {
  const out: string[] = [];
  const push = (epId: string) => { if (!out.includes(epId)) out.push(epId); };
  for (const id of ids) {
    for (const epId of epByRecordId.get(id) ?? []) push(epId);
    for (const msgId of msgByL1.get(id) ?? []) for (const epId of epByRecordId.get(msgId) ?? []) push(epId);
  }
  return out;
}

export interface SoulMergeContext {
  updatesInWindow?: Partial<Record<SoulLayer, number>>;
  /** A1：被 consolidate 取代（validTo 非空）的 itemId，不允许当改写目标。 */
  superseded?: Set<string>;
  /** 本轮可引用的事件 id 池；给定时候选里的 ep-* 会被过滤到池内（治 LLM 编 id）。 */
  episodeIds?: Set<string>;
  /** voice few-shot 的合法原话池：recordId → 原文。 */
  voiceRecords?: Map<string, string>;
  /** 本轮事件池：self 层的「我表过态」判定要读 agentStance。 */
  episodesById?: Map<string, SoulEpisode>;
  /** P2-E：person_key → 展示名（human 条目 meta.person.displayName）。 */
  personNamesByKey?: Map<string, string>;
  /** 真实触发来源（lifecycle/import/replay/…），写进准入/改写/拒绝账本；缺省 "worker"。 */
  trigger?: string;
}

/**
 * S7 正向来源：只有「用户明确认可」或「事件 outcome 判定解决」才记 trust 事实。
 * 只产出 meta（来源 + 方向 + 时刻），不写文本——信任是证据给的，不是形容词堆出来的。
 */
export function trustMetaFromEpisodes(episodes: SoulEpisode[], now: string): Record<string, unknown> | null {
  const positive = (episodes ?? []).some(
    (ep) => /(?:解决|修复|通过|搞定|完成|有效|认可)/u.test(ep.outcome ?? "") || /(?:谢谢|认可|信任|不错|很好|靠谱|对了|可以)/u.test(ep.userStance ?? ""),
  );
  return positive ? { trust: true, direction: "up", positiveSource: "user_ack_or_resolved", trustUpdatedAt: now } : null;
}

function mergeCandidates(
  base: PersonaItem[],
  candidates: SoulMergeCandidate[],
  now: string,
  cfg: SoulMaintenanceConfig,
  userCorpus: string[],
  opts?: SoulMergeContext,
): {
  items: PersonaItem[];
  admitted: PersonaItem[];
  updated: number;
  rejections: Array<{ layer: string; text: string; codes: string[]; detail?: string }>;
  ledger: SoulLedgerEntry[];
  /** P0-2：本轮门拒按 (day, code, layer) 聚合后的增量（不落账本，进 soul_gate_stats）。 */
  gateStats: SoulGateStatBump[];
} {
  const map = new Map(base.map((i) => [i.itemId, { ...i }]));
  const admitted: PersonaItem[] = [];
  const rejections: SoulWorkerReport["rejections"] = [];
  const ledger: SoulLedgerEntry[] = [];
  // 账本 trigger 必须写真实来源：所有条目都写 "worker" 时，回放分不清
  // 「生命周期 tick 长出来的」和「导入/回放长出来的」，同一 entryId 也无法追溯触发面。
  const trigger = opts?.trigger ?? "worker";
  let updated = 0;
  const updatesThisRun = new Map<SoulLayer, number>();
  const voiceCorpus = [...userCorpus, ...(opts?.voiceRecords ? [...opts.voiceRecords.values()] : [])];
  // P0-2：拒绝不再逐条落账本（同一候选每 tick 都可能被拒，24h 785 行里 704 行是它，
  // 还把 6h 告警抑制所依赖的「最近 200 行」窗口挤出真实告警）。改按 (day, code, layer) 聚合，
  // 拒绝仍可按 code 统计——只是不再冒充「人格变更」占账本行。
  const gateStats = new Map<string, SoulGateStatBump>();
  // 第 5 个参数（evidenceIds）保留在签名上是为了不改 12 处调用点：拒绝不再逐条落账本，
  // 只按 (day, code, layer) 聚合计数，回归时若要回放「当时拒了哪几条」再从 candidates 里取。
  const reject = (layer: SoulLayer, text: string, codes: string[], detail: string, _evidenceIds: string[]) => {
    rejections.push({ layer, text, codes, detail });
    // 原文片段仍留在本轮 report.rejections 里（回放校准的输入），只是不进账本。
    const day = now.slice(0, 10);
    for (const code of codes.length > 0 ? codes : ["unknown"]) {
      const key = `${layer}|${code}`;
      const cur = gateStats.get(key);
      if (cur) cur.count += 1;
      else gateStats.set(key, { day, code, layer, count: 1, at: now });
    }
  };
  /**
   * P2-E：候选 → 唯一的在场人。
   * 只有 human 层挂人：identity/values/relationship 是「我」的人格，不该被某个自然人领走。
   * 0 人=不写（全局共性行，恒在场）；≥2 人=不写——同时涉及两人，归到谁都是猜。
   */
  const personMetaOf = (layer: SoulLayer, epIds: string[] | undefined): Record<string, unknown> | undefined => {
    if (layer !== "human") return undefined;
    const keys = new Set<string>();
    for (const id of epIds ?? []) {
      for (const key of opts?.episodesById?.get(id)?.persons ?? []) {
        if (typeof key === "string" && key !== "") keys.add(key);
      }
    }
    if (keys.size !== 1) return undefined;
    const key = [...keys][0]!;
    const displayName = opts?.personNamesByKey?.get(key) ?? "";
    return { key, ...(displayName === "" ? {} : { displayName }) };
  };
  /**
   * Round27：单事件准入要能指着「这件事里的东西」说话。
   * 只把被引 episode 的原文拼起来交给门，判断在 gates.hasConcreteReferent（不在这里重复判）。
   */
  const evidenceTextsOf = (ids: string[] | undefined): string[] | undefined => {
    if (!ids || ids.length === 0 || !opts?.episodesById) return undefined;
    const texts: string[] = [];
    for (const id of ids) {
      const ep = opts.episodesById.get(id);
      if (!ep) continue;
      const parts = [ep.title, ep.object, ep.userStance, ep.agentStance, ep.cost, ep.outcome, ep.quote?.text ?? ""];
      const joined = parts.filter((t) => typeof t === "string" && t.trim() !== "").join(" ");
      if (joined !== "") texts.push(joined);
    }
    return texts.length > 0 ? texts : undefined;
  };
  for (const raw of candidates) {
    const existing = [...map.values()];
    // S5：情绪不再有否决权（mood_gate defer 语义退场）——情绪只影响判断倾向与
    // 排期记录（report.mood.gate 仍可观测），不能把一批有证据的候选整轮挡在门外。
    // 事件证据只认本轮真实存在的事件（LLM 编造的 ep-* 直接丢弃，不参与计数）。
    const episodeIds = opts?.episodeIds
      ? (raw.episodeIds ?? []).filter((id) => opts.episodeIds!.has(id))
      : raw.episodeIds;
    const fewShots = raw.fewShots
      ? raw.fewShots.filter((q) => (opts?.voiceRecords ? opts.voiceRecords.has(q.recordId) : true))
      : undefined;
    const cand: SoulMergeCandidate = { ...raw, episodeIds, fewShots };
    // P2-E：这条候选最终归属的唯一在场人（只有 human 会命中，见 personMetaOf）。
    const person = personMetaOf(cand.layer, cand.episodeIds);
    // S7 关系对象化：按 object 聚类，每人 ≤3 行。当前只有一个「他」，因此同一桶计数；
    // 到上限就不再新增，转而靠 α 改写合并——关系是史，不是越堆越多的档案。
    // 放在内容门之前：池结构上限与「这条写得像不像关系」是两件事，先答能不能加。
    if (cand.layer === "relationship") {
      const activeRel = [...map.values()].filter((i) => i.layer === "relationship" && i.state !== "merged" && i.state !== "frozen");
      if (activeRel.length >= 3) {
        reject(cand.layer, cand.text, ["relationship_person_cap"], `关系层已有 ${activeRel.length} 行（每人上限 3），请改写既有条目而不是新增`, cand.evidenceIds);
        continue;
      }
    }
    // 自我模型必须「我表过态」：只引用了用户单方面纠正、我当时没说话的 episode，
    // 长出来的只是「他对我的要求」，不是「我答应过自己什么」。
    if (cand.layer === "self" && opts?.episodesById) {
      const cited = (cand.episodeIds ?? [])
        .map((id) => opts.episodesById!.get(id))
        .filter((ep): ep is SoulEpisode => Boolean(ep));
      const owned = cited.filter((ep) => typeof ep.agentStance === "string" && ep.agentStance.trim() !== "");
      if (owned.length === 0) {
        reject(cand.layer, cand.text, ["self_not_owned"], "self 只引用了用户单方发言，没有我自己的表态", cand.evidenceIds);
        continue;
      }
    }
    // identity/values 不能只是用户标准的镜像：被引事件里至少要有一条「我当时表过态/做过选择」。
    // 2026-11-05 生产 review：4 条 identity 全是「我站在…宁可…也不…」，证据却全来自用户纠正，
    // 我从来没有在事件里选择过——那长出来的是他对我的要求，不是我的立场。
    if ((cand.layer === "identity" || cand.layer === "values") && opts?.episodesById) {
      const cited = (cand.episodeIds ?? [])
        .map((id) => opts.episodesById!.get(id))
        .filter((ep): ep is SoulEpisode => Boolean(ep));
      const owned = cited.filter((ep) => typeof ep.agentStance === "string" && ep.agentStance.trim() !== "");
      if (cited.length > 0 && owned.length === 0) {
        reject(cand.layer, cand.text, ["agent_stance_missing"], `${cand.layer} 只引用了用户单方发言的事件，没有我自己的选择`, cand.evidenceIds);
        continue;
      }
    }
    // 关系必须是「史」，不是档案：必须引 ≥minEpisodeEvidence 个他真说过话的 episode。
    // 只写「我们长期协作、他信任我」这种评价，没有具体来路，就是用户档案/合同，不是关系。
    if (cand.layer === "relationship" && opts?.episodesById) {
      const cited = (cand.episodeIds ?? [])
        .map((id) => opts.episodesById!.get(id))
        .filter((ep): ep is SoulEpisode => Boolean(ep));
      const voiced = cited.filter((ep) => Boolean(ep.quote?.text || ep.userStance));
      if (voiced.length < cfg.minEpisodeEvidence) {
        reject(cand.layer, cand.text, ["relationship_history_missing"], `relationship 只引了 ${voiced.length} 个有原话的事件（需 ≥${cfg.minEpisodeEvidence}）`, cand.evidenceIds);
        continue;
      }
    }
    // 证据计数必须覆盖三条合法来源：L1 记录、事件（ep-*）、voice 的逐字原话。
    // 只数 L1 会把「模型按 prompt 只引事件」的候选全部误杀（生产实拍：57 条/轮
    // insufficient_evidence，identity/voice/narrative 因此永远为 0）——这正是
    // 「生成源换成事件层、证据门却还只认 L1」的断链。
    //
    // P2-4（2026-11-07 审计）已评估未采纳：把口径改成「按会话/按天去重」会在
    // 单日真实对话上把整条产线挡死（实测 e2e：同一天两轮、minEvidence=2，
    // 去重后恒为 1 → identity 永不入库），而 minEvidence 的语义本来就是
    // 「不同证据记录数」。要治「同一轮被复述三次」得先改判据定义（按
    // (day, object) 去重 + 要求 outcome 不同），属 P2 提案，本轮不动。
    const evidenceCount = new Set([
      ...cand.evidenceIds,
      ...(cand.episodeIds ?? []),
      ...(cand.fewShots ?? []).map((q) => q.recordId),
    ]).size;
    if (evidenceCount < cfg.minEvidence) {
      reject(cand.layer, cand.text, ["insufficient_evidence"], `独立证据 ${evidenceCount} < ${cfg.minEvidence}`, cand.evidenceIds);
      continue;
    }

    // ① α 有界改写：同层已有一条高相似条目 → 视为它的改写，而不是新增一条。
    // 不这样做的话旧条目永不退场，人格会同时挂「旧说法」和「新说法」两套互相矛盾的自我描述。
    // 判定与执行都走 persona.planUpdate（α 单一源），超限即拒，绝不整块翻修。
    let target: PersonaItem | null = null;
    let bestSim = 0;
    for (const it of map.values()) {
      if (it.layer !== cand.layer || it.state === "merged") continue;
      const sim = textSimilarity(it.text, cand.text);
      if (sim > bestSim) {
        bestSim = sim;
        target = it;
      }
    }
    if (target && bestSim >= UPDATE_MATCH_SIMILARITY) {
      if (opts?.superseded?.has(target.itemId)) {
        reject(cand.layer, cand.text, ["superseded"], "目标已被结论合并取代，不再改写（等新结论）", cand.evidenceIds);
        continue;
      }
      const upd = planUpdate(target, cand.text, now, cfg);
      if (!upd.ok) {
        reject(cand.layer, cand.text, ["alpha_exceeded"], upd.reason ?? "改写幅度超 α", cand.evidenceIds);
        continue;
      }
      const others = [...map.values()].filter((i) => i.itemId !== target!.itemId);
      const reports = evaluateCandidate(upd.item.text, {
        layer: cand.layer,
        now,
        existing: others,
        config: cfg,
        layerUsedChars: layerUsedChars(cand.layer, others),
        userCorpus: voiceCorpus,
        evidenceOrigins: cand.origins,
        evidenceEpisodeIds: cand.episodeIds,
        evidenceTexts: evidenceTextsOf(cand.episodeIds),
        voiceFewShots: cand.fewShots,
        personName: cfg.personName,
        checkDuplicate: false,
      });
      if (!allPass(reports)) {
        const failed = reports.filter((r) => !r.pass);
        reject(cand.layer, cand.text, failed.map((r) => r.code), failed[0]?.detail ?? failed[0]?.code ?? "gate_failed", cand.evidenceIds);
        continue;
      }
      const usedInWindow = opts?.updatesInWindow?.[target.layer] ?? 0;
      const usedThisRun = updatesThisRun.get(target.layer) ?? 0;
      if (updated >= cfg.maxUpdatedPerCycle) {
        reject(cand.layer, cand.text, ["cycle_cap"], `本轮改写已达 ${cfg.maxUpdatedPerCycle} 条上限`, cand.evidenceIds);
        continue;
      }
      if (usedInWindow + usedThisRun + 1 > cfg.windowRewrites) {
        reject(cand.layer, cand.text, ["window_exceeded"], `窗口内已改写 ${usedInWindow + usedThisRun} 次，上限 ${cfg.windowRewrites}`, cand.evidenceIds);
        continue;
      }
      const day = now.slice(0, 10);
      const sameText = upd.diff === 0;
      // A1 Round7 复核：同一批老记录每 tick 复现时，候选的 evidenceIds 与既有条目完全重合，
      // 但旧代码照样把「今天」塞进 evidenceDays 并按 planRevive 复活 —— 等于自己造了一个新证据日，
      // frozen/degraded 被老证据无限拉回 active。只有真的带来没见过的证据 id 才允许续命/记新日期。
      const hasNewEvidence = cand.evidenceIds.some((id) => !target.evidenceIds.includes(id));
      // A1 Round10（CP1）：α 有界改写也是「正文变了」。若候选没带来任何新证据，
      // 仅凭模型复述同一批旧证据就允许改字，等于「无新证据也能漂移」——生产已在
      // 2026-11-18T12:42 发生过一次 identity alpha_update。这里直接拒绝改写，
      // 保留原文；同文刷新证据 / 续命 / 复活仍走下面的路径。
      if (!sameText && !hasNewEvidence) {
        reject(
          cand.layer,
          cand.text,
          ["no_new_evidence"],
          "候选没有带来新证据：只允许刷新证据，不允许改正文（A1 Round10）",
          cand.evidenceIds,
        );
        continue;
      }
      // A1 Round13（CP1）：同一段文本 + 同一批证据的「重谈」不该写成一次 update。
      // 生产 self:hx-faab7d70a9ca 有 27 条同文 update 与 28 条 drift 交替：文本 len=114 一个字没变、
      // evidence 恒为同一个 ep-*，账本却看起来一直在动。只有正文变化或真带来新证据才落一行，
      // 否则整轮跳过（不写账本、不占 churn 额度、不刷新 lastEvidenceAt）。
      if (sameText && !hasNewEvidence) {
        continue;
      }
      // P2-E：唯一在场人 → 改写后的 human 条目保住/补上 meta.person；没有唯一人时**不动**
      // 既有 meta（旧绑定可能是对的，凭空抹掉比留着更像污染）。
      let nextMeta = sameText ? target.meta : { ...(target.meta ?? {}), lastRewriteAt: now };
      if (person) nextMeta = { ...(nextMeta ?? {}), person };
      // A1 Round24（r24b-a1 CP1）：复活要拿 planRevive 的**整个**返回值，不能只取 .state。
      // 旧写法 `...target` 把旧 driftHistory / validTo 原样带进新行，只补删了 validTo：
      // frozen 条目复活后下一次 measureDrift 仍读旧漂移史，立刻又 freeze（复活与冻结在相邻 tick 抵消）。
      const revivePlan =
        (target.state === "frozen" || target.state === "degraded") && hasNewEvidence
          ? planRevive(target, now, cand.evidenceIds)
          : null;
      const next: PersonaItem = {
        ...(revivePlan ?? target),
        text: upd.item.text,
        // A1 Round8 复核：lastEvidenceAt 是「最后一次出现**新**证据的时间」，不是「最后一次被重谈」。
        // 旧代码无条件写 now，于是每 tick 复现的老主张把年龄刷成 0：degraded 既不能按 30 天继续老化，
        // 也不会冻到 90 天，永久停在 degraded（生产 voice 13/13 degraded、last_evidence_at 却是当天）。
        lastEvidenceAt: hasNewEvidence ? now : target.lastEvidenceAt,
        updatedAt: now,
        evidenceIds: Array.from(new Set([...target.evidenceIds, ...cand.evidenceIds])),
        // evidenceDays 记「证据出现的自然日」——陈旧/复现判定要的是日期，不是记录 id。
        // 没有新证据就不写今天，否则今天恒在集合里，生命周期判定永远看不到「陈旧」。
        evidenceDays: hasNewEvidence ? Array.from(new Set([...target.evidenceDays, day])) : target.evidenceDays,
        evidenceOrigins: Array.from(new Set<EvidenceOrigin>([...target.evidenceOrigins, ...cand.origins])),
        // 只有正文真的变了才记「改写时间」；同文刷新证据/复活不占 churn 额度。
        meta: nextMeta,
      };
      // 复活即重新参与注入：失效期末端必须清掉，否则读侧仍按「已过期」处理。
      // （planRevive 已经在返回值里删过 validTo，这里再删一次是防 `...target` 路径回归。）
      if (next.state === "active" && target.state !== "active") {
        delete (next as { validTo?: string }).validTo;
        delete (next as { driftHistory?: number[] }).driftHistory;
      }
      map.set(next.itemId, next);
      if (!sameText) {
        updated += 1;
        updatesThisRun.set(next.layer, usedThisRun + 1);
      }
      ledger.push(
        ledgerOf(
          target,
          next,
          now,
          trigger,
          "update",
          sameText
            ? target.state === "frozen" || target.state === "degraded"
              ? `新证据刷新（${target.state} → active）`
              : "新证据刷新"
            : `α 有界改写（差异 ${upd.diff.toFixed(2)} ≤ ${cfg.alpha}）`,
          sameText ? (target.state === "frozen" || target.state === "degraded" ? ["evidence", "revive"] : ["evidence"]) : ["alpha_update"],
        ),
      );
      continue;
    }

    // ② 真新条目：走完整准入门（含池预算与重复门）。
    // valid_from 取「被引用事件里最早的那一个」：它才是这条事实第一次被证据支持的时刻。
    // 拿不到事件（无 episodesById 或候选没引事件）就不传，交给 makePersonaItem 缺省—— 
    // 宁可缺，也不写一个和 createdAt 同值的假起点。
    const citedAt = (cand.episodeIds ?? [])
      .map((id) => opts?.episodesById?.get(id)?.at)
      .filter((at): at is string => typeof at === "string" && at !== "")
      .sort();
    const res = planAdmit({
      layer: cand.layer,
      text: cand.text,
      now,
      ...(citedAt.length > 0 ? { validFrom: citedAt[0] } : {}),
      existing,
      config: cfg,
      userCorpus: voiceCorpus,
      evidenceOrigins: cand.origins,
      evidenceIds: cand.evidenceIds,
      evidenceDays: [now.slice(0, 10)],
      evidenceEpisodeIds: cand.episodeIds,
      evidenceTexts: evidenceTextsOf(cand.episodeIds),
      voiceFewShots: cand.fewShots,
      weight: cand.layer === "boundary" ? 0.9 : 0.6,
      meta: { source: cand.origins.join("+"), minedAt: now, ...(person ? { person } : {}) },
    });
    if (!res.item) {
      const failed = res.reports.filter((r) => !r.pass);
      reject(cand.layer, cand.text, failed.map((r) => r.code), failed[0]?.detail ?? failed[0]?.code ?? "gate_failed", cand.evidenceIds);
      continue;
    }
    // S7 正向来源：用户明确认可 / 事件 outcome 判定解决时，关系条目记一条 trust 事实。
    // 只标来源与方向，不改写文本——信任是证据给的，不是形容词堆出来的。
    if (cand.layer === "relationship" && opts?.episodesById) {
      const cited = (cand.episodeIds ?? []).map((id) => opts.episodesById!.get(id)).filter((ep): ep is SoulEpisode => Boolean(ep));
      const trust = trustMetaFromEpisodes(cited, now);
      if (trust) res.item.meta = { ...(res.item.meta ?? {}), ...trust };
    }
    map.set(res.item.itemId, res.item);
    admitted.push(res.item);
    ledger.push(ledgerOf(undefined, res.item, now, trigger, "admit", "准入", res.reports.map((r) => r.code)));
  }
  return { items: [...map.values()], admitted, updated, rejections, ledger, gateStats: [...gateStats.values()] };
}

/** 判侧一次调用：把「抛错」与「解析出零票但原始输出非空（invalid>0）」折算成 judge_failed。 */
type TraitJudgeOutcome = { ok: true; value: TraitProtocolOutput } | { ok: false; reason: string };

async function traitJudgeOnce(
  judge: (episodes: SoulEpisode[]) => Promise<TraitProtocolOutput>,
  episodes: SoulEpisode[],
): Promise<TraitJudgeOutcome> {
  try {
    const value = await judge(episodes);
    if (value.votes.length === 0 && value.invalid > 0) return { ok: false, reason: `zero_votes invalid=${value.invalid}` };
    return { ok: true, value };
  } catch (err) {
    return { ok: false, reason: `threw: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** 统一的 trait 报告形状：没跑（drift=null）与跑过都出同一套字段，汇总日志不必判空。 */
/**
 * 每会话本轮最多收 cap 条新事件（B1）。
 * 排序：非 work 优先——追责/纠正/取舍是他当面给的态度，派活只是动作词兜底，不能把
 * 追责挤到下一 tick；同类按 at 新→旧。未入选的不会丢：下一 tick 重算时它们仍是 fresh。
 */
export function capFreshEpisodesPerSession(
  eps: SoulEpisode[],
  cap: number = EPISODE_PER_SESSION_PER_TICK,
): SoulEpisode[] {
  if (cap <= 0 || eps.length === 0) return [];
  const bySession = new Map<string, SoulEpisode[]>();
  for (const ep of eps) {
    const list = bySession.get(ep.sessionId);
    if (list) list.push(ep);
    else bySession.set(ep.sessionId, [ep]);
  }
  const out: SoulEpisode[] = [];
  for (const list of bySession.values()) {
    list.sort(
      (a, b) =>
        Number(b.kind !== "work") - Number(a.kind !== "work") || Date.parse(b.at) - Date.parse(a.at),
    );
    out.push(...list.slice(0, cap));
  }
  return out;
}

function traitReportOf(
  state: AxisVector,
  drift: ReturnType<typeof driftTraits> | null,
): NonNullable<SoulWorkerReport["trait"]> {
  const axes = drift?.axes ?? [];
  return {
    changed: drift?.changed ?? false,
    votes: drift?.votes ?? 0,
    rejectedVotes: drift?.rejected ?? 0,
    applied: drift?.votes ?? 0,
    rejected: drift?.rejected ?? 0,
    deltas: axes.filter((a) => a.delta !== 0).map((a) => ({ axis: a.axis, delta: a.delta })),
    l1Clamped: drift?.l1Clamped ?? false,
    stateL1: Number(l1Norm(state).toFixed(4)),
    axes: axes.map((a) => ({ axis: a.axis, net: a.net, delta: a.delta, ...(a.reason ? { reason: a.reason } : {}) })),
    labels: { admitted: 0, merged: 0, rejected: 0 },
  };
}

/**
 * 逐轴粗比（4 位小数 / 5e-5）：它只决定「这一 tick 要不要把回淡结果写回库」，不是正确性闸门。
 *
 * 为什么粗比：decay 每 tick 只把偏离量缩 8.02e-5（半衰期 60 天、tick 10 分钟）。逐位比会让
 * 每个 tick 都白写一次库。粗比等于把「落盘」量化到 5e-5 —— 这是值空间上的舍入，不是停摆：
 * 偏离 0.1 约 1 小时落一次，偏离 0.01 约 10 小时，偏离本身 < 5e-5 的轴一次都不写
 * （它已经坐在 seed 上了，写与不写没有区别）。
 *
 * 注意别把两处精度搞混：trait-homeostasis 的**回淡值**保留 10 位小数（见其文件头「量化精度」段），
 * 那里防的是「回淡被舍回原值、功能静默失效」；这里刻意比它粗，防的是「每 tick 白写一次库」。
 * 两者用途不同，不要为了「统一精度」把这里改成 10 位——那会让每个租户每天多写 144 次。
 */
function traitAxesMoved(state: AxisVector, prev: AxisVector | null | undefined): boolean {
  if (!prev) return true;
  for (const axis of SOUL_AXES) {
    const a = state[axis];
    const b = prev[axis];
    if (typeof a !== "number" || typeof b !== "number" || !Number.isFinite(a) || !Number.isFinite(b)) {
      return true;
    }
    if (Number(a.toFixed(4)) !== Number(b.toFixed(4))) return true;
  }
  return false;
}

// 证据时钟（A1 Round19）：lastEvidenceAt 只前进到「最新一条证据本身的时间」，不写 tick 时刻。
// 回填旧事件（ep.at 早于现有证据）既不能把老化钟归零，也不能让时钟倒退。
export function advanceEvidenceClock(prevLast: string | undefined, evidenceAts: readonly string[]): string {
  let newest = String(prevLast ?? "");
  for (const at of evidenceAts) {
    const v = String(at ?? "");
    if (v !== "" && v > newest) newest = v;
  }
  return newest;
}

/**
 * 同对象活池上限（结论合并 maxPerObject，persona.ts consolidatePersona）。
 *
 * A3（2026-11-22 攻击）：事件史长出分支原来在 admit 前不看这个上限，于是条目先进 map、
 * 紧接着同一个 map 上的 consolidatePersona 又把它踢出去——同一毫秒一条 admit + 一条 invalidate，
 * 库里从未真正有过这条「活」事实，账本与 report.historyAdded 却被刷满。
 * 生产实测 relationship：admit 17723 行只有 97 个 distinct item_id，invalidate 17704/78。
 */
export const PERSONA_CAP_PER_OBJECT = 3;

/** 结论合并的保留序（weight desc → lastEvidenceAt desc → itemId asc），与 persona.ts 逐字同向。 */
function comparePersonaRank(a: PersonaItem, b: PersonaItem): number {
  return (
    b.weight - a.weight
    || Date.parse(b.lastEvidenceAt) - Date.parse(a.lastEvidenceAt)
    || a.itemId.localeCompare(b.itemId)
  );
}

/**
 * 同对象活池预检：这条 (layer, meta.object) 现在进得去吗。
 *
 * 口径必须与 consolidatePersona 的分组口径逐字一致（state active/degraded、validTo 为空、
 * object trim 后非空、key = layer + NUL + object），否则预检说「放得下」、合并说「超了」，
 * 又变成两条读数互不自洽。object 为空的层（voice 等）不受上限约束，恒放行。
 *
 * 已满时的判据不是「先来先占」，而是**同 consolidate 的保留序**：只有当这条比现存前 N 名里
 * 最差的那条更好时才放进来（放进来后由 consolidate 正常取代最差的一条，那是真实变更，要记账）；
 * 比不过就整条跳过，既不写 admit 也不写 invalidate —— 它本来就没资格进池子。
 */
export function shouldAdmitIntoObjectBucket(
  items: Iterable<PersonaItem>,
  candidate: PersonaItem,
  maxPerObject: number = PERSONA_CAP_PER_OBJECT,
): boolean {
  const object = String((candidate.meta ?? {}).object ?? "").trim();
  if (object === "") return true;
  const cap = Math.max(1, Math.floor(maxPerObject));
  const peers: PersonaItem[] = [];
  for (const it of items) {
    if (it.layer !== candidate.layer) continue;
    if (it.state !== "active" && it.state !== "degraded") continue;
    if (typeof it.validTo === "string" && it.validTo !== "") continue;
    if (String((it.meta ?? {}).object ?? "").trim() !== object) continue;
    if (it.itemId === candidate.itemId) continue;
    peers.push(it);
  }
  if (peers.length < cap) return true;
  peers.sort(comparePersonaRank);
  const worstKept = peers[cap - 1];
  if (!worstKept) return true;
  return comparePersonaRank(candidate, worstKept) < 0;
}

/**
 * 3d-2 收敛：同对象桶超额时，哪些**本轮新写**要撤回。
 *
 * A3r3（2026-11-22 攻击）：3d-1 逐条判只问「这条放得进吗」，可桶里同时有两条以上本轮新写时，
 * 各自的对比对象都是「旧的最差那条」，于是个个放行、桶就超额；consolidatePersona 的
 * slice(cap) 分不清谁是新写的，会把其中某条本轮新写当场作废，账本上又一次 admit+invalidate
 * 同 tick（生产数到 54 组）。这里先把超额消化在本轮新写上：桶里排到 cap 之外的，若是本轮新写
 * 就地撤回；若是存量则不动，留给 consolidate 正常取代并记账（存量被取代是真实变更，要留账）。
 *
 * @param items 当前活池（会被过滤，不修改）
 * @param isThisTickWrite 判定「这条是不是本轮刚写的」（worker 里由 personaDisposition 提供）
 * @param maxPerObject 同对象上限（默认 PERSONA_CAP_PER_OBJECT）
 * @returns 需要撤回的 itemId 列表（同一桶内按保留序从最差开始，撤到不超额为止）
 */
export function planBucketOverflow(
  items: Iterable<PersonaItem>,
  isThisTickWrite: (itemId: string) => boolean,
  maxPerObject: number = PERSONA_CAP_PER_OBJECT,
): string[] {
  const cap = Math.max(1, Math.floor(maxPerObject));
  const buckets = new Map<string, PersonaItem[]>();
  for (const it of items) {
    if (it.state !== "active" && it.state !== "degraded") continue;
    if (typeof it.validTo === "string" && it.validTo !== "") continue;
    const object = String((it.meta ?? {}).object ?? "").trim();
    if (object === "") continue;
    const key = it.layer + "\u0000" + object;
    const list = buckets.get(key);
    if (list) list.push(it);
    else buckets.set(key, [it]);
  }
  const revoke: string[] = [];
  for (const list of buckets.values()) {
    if (list.length <= cap) continue;
    // 从最差的开始撤，每撤一条桶里就少一条；撤到 cap 以内立刻停，不多撤。
    // comparePersonaRank 是「好的排前面」，所以 slice(cap) 拿到的是落选池、里面仍是好→差，
    // 反转一次才是真·最差先撤（日志与返回值都按这个顺序读，反了会看不懂）。
    let remaining = list.length;
    for (const it of [...list].sort(comparePersonaRank).slice(cap).reverse()) {
      if (remaining <= cap) break;
      if (!isThisTickWrite(it.itemId)) continue;
      revoke.push(it.itemId);
      remaining -= 1;
    }
  }
  return revoke;
}

export async function runSoulMaintenance(deps: SoulWorkerDeps): Promise<SoulWorkerReport> {
  const cfg = resolveSoulConfig(deps.config);
  const now = deps.now ?? new Date().toISOString();
  const report: SoulWorkerReport = {
    at: now,
    trigger: deps.trigger,
    tenant: deps.tenant,
    stored: false,
    imported: 0,
    admitted: 0,
    updated: 0,
    rejected: 0,
    reclassified: 0,
    retired: 0,
    merged: 0,
    degraded: 0,
    frozen: 0,
    revived: 0,
    ledgerEntries: 0,
    budgets: [],
    mood: null,
    rejections: [],
    drift: [],
    alerts: [],
  };
  const store = deps.store;
  // 阶段 1.5（2026-11-23）：六轴状态此前只活在「特质层」那个 if 块里（:1814 的 let traitState），
  // 块一结束就没了作用域 —— 于是后面心境积分算半衰期时读不到人格，情绪永远不被性格调制，
  // D3「同一串刺激打到两种人格曲线应不同」在结构上不可能成立。
  // 提到函数作用域：特质层判出来后写入，心境段读取，两处同一份真源。
  let traitStateForMood: AxisVector | null = null;
  // 是否**声明过**人格（表单里有特质）。心境调制只对声明了人格的 agent 生效：
  // 没声明人格的租户，半衰期恒为配置值（ADR-0026/0027 的 48h），否则「同一份心境换个 agent
  // 就是另一个数」，读侧没法复算，p4/p5 三个端到端用例（42.3 vs 48）就是被这条打红的。
  let traitDeclaredForMood = false;

  // 1) 生命周期基线
  // 2026-11-07（P0-0）：core_memory 槽位通道整体移除——soul 侧不再读槽（readCore 调用点归零），
  // 人格来源只剩 episode-history 与 l1+model+episode 两条。槽位行由 core-proposal 侧删除。
  const existing = typeof store.listSoulPersona === "function" ? ((await store.listSoulPersona(deps.tenant, { includeSuperseded: true })) ?? []) : [];
  const ledger: SoulLedgerEntry[] = [];
  const map = new Map(existing.map((i) => [i.itemId, { ...i }]));
  // A1（2026-11-18 复核）：结论合并取代的行仍在库里（state 仍 active/degraded、只有 validTo 非空）。
  // 旧实现 listSoulPersona 默认把这些行过滤掉，于是事件史 map.get 取不到 → 每 tick 重新 admit
  // 并 upsert（不写回 meta.validTo），把 consolidate 的决定撤销（回放实测 239 条 admit 发生在
  // invalidate 之后）。取代是结论，不是待复活的降级：本 tick 一律跳过这些 id。
  const supersededIds = new Set(
    existing
      .filter(
        (it) =>
          (it.state === "active" || it.state === "degraded") &&
          typeof it.validTo === "string" &&
          it.validTo !== "",
      )
      .map((it) => it.itemId),
  );

  // 1-0) 历史槽导入退出人格注入层（2026-11-05 用户拍板「我允许，你做完吧」）。
  // 旧实现把 strict_rule/identity 逐行导入 boundary/identity，导致「补货查询流程」「TDB git
  // 操作」「NC 客开红线」被当成「我不做的事」注入——操作约束伪装成人格，且一旦人格 boundary
  // 非空就把旧红线段接管掉。现在：导入条目冻结（仍可审计/回滚），红线继续由 strict_rule
  // 操作约束段渲染（见 soul-assembler.ts:631），人格层只长自己的取舍。
  // 2026-11-07（P0-0）：槽位通道已删，本段不再读 core_memory，只做一次性清退（已 frozen 跳过）。
  const legacySlotItems = [...map.values()].filter(
    (it) => (it.meta as { source?: unknown } | undefined)?.source === "slot-import",
  );
  if (legacySlotItems.length > 0) {
    for (const it of legacySlotItems) {
      // boundary：历史操作红线下沉 strict_rule。relationship：槽导入是用户档案
      // （姓名/时区/妻子账号），不是关系史，必须退出「我和他的关系」。
      // values/identity 等其它层仍保留，等新证据替换——整层冻结会把注入清空。
      const exitLayer = it.layer === "boundary" || it.layer === "relationship";
      if (!exitLayer || it.state === "frozen") continue;
      const retired: PersonaItem = freezeItem(it, now);
      map.set(retired.itemId, retired);
      report.retired = (report.retired ?? 0) + 1;
      ledger.push(
        ledgerOf(
          it,
          retired,
          now,
          deps.trigger,
          "retire",
          it.layer === "relationship"
            ? "槽导入的用户档案退出关系层；关系史只留有事件证据的生成条目"
            : "历史操作红线退出人格层，下沉为操作约束（strict_rule 段继续渲染）",
          ["legacy_slot_retired"],
        ),
      );
    }
  }
  // 1-0b) voice 语义纠偏（2026-11-05 生产 review）：旧管线的 voice few-shot 取自用户原话，
  // 生成结果整层写成「他开口像下工单」——注入标题却是「## 我的说话方式」。这不是措辞问题，
  // 是把用户画像冒充成我的人格。新判据要求第一人称；旧条目冻结、让位给 assistant 语料重生成。
  // 1-0c) 既有 voice 条目的 fewShot 若早于「证据链修复」落库，recordId 只在 meta 里、
  // 没进 evidenceIds；这里做一次幂等回填，保证审计能从条目一步回查 L0 原话。
  for (const it of [...map.values()]) {
    if (it.layer !== "voice") continue;
    const shots = Array.isArray((it.meta as { fewShot?: unknown } | undefined)?.fewShot)
      ? ((it.meta as { fewShot: Array<{ recordId?: unknown }> }).fewShot)
      : [];
    const ids = shots.map((q) => q?.recordId).filter((x): x is string => typeof x === "string" && x !== "");
    const missing = ids.filter((id) => !it.evidenceIds.includes(id));
    if (missing.length === 0) continue;
    const repaired: PersonaItem = { ...it, evidenceIds: Array.from(new Set([...it.evidenceIds, ...missing])) };
    map.set(repaired.itemId, repaired);
    ledger.push(
      ledgerOf(it, repaired, now, deps.trigger, "update", `补齐 voice fewShot 证据 ${missing.length} 条`, ["evidence_repair"]),
    );
  }
  for (const it of [...map.values()]) {
    if (it.layer !== "voice" || it.state === "frozen" || it.state === "merged") continue;
    if (isSelfVoice(it.text)) continue;
    const retired: PersonaItem = freezeItem(it, now);
    map.set(retired.itemId, retired);
    report.retired = (report.retired ?? 0) + 1;
    ledger.push(
      ledgerOf(it, retired, now, deps.trigger, "retire", "voice 是第三人称用户画像，不是我的语体；冻结后用 assistant 原话重生成", [
        "voice_self_missing",
      ]),
    );
  }

  // 1a) 槽导入已移除（2026-11-07 P0-0）：core_memory 的 identity/self_identity/strict_rule/
  // core_value 不再进入人格层。红线由 strict_rule 操作约束段渲染，人格只吃事件史与证据。
  // 1b) 节流：LLM 改写与漂移是重活（一轮几十次模型/向量调用），按 updateIntervalHours 到期才跑；
  // 生命周期（降级/冻结）、心境积分每个 tick 照跑（便宜且与时间相关）。
  // 到期锚点记在账本 action="cadence"——配置项必须真接线，否则 updateIntervalHours 就是死配置。
  let cadenceSkipped: string | undefined;
  const recentLedger =
    typeof store.listSoulLedger === "function"
      ? ((await Promise.resolve(store.listSoulLedger(deps.tenant, 200))) ?? [])
      : [];
  // 回滚是生命周期的一步，不是只给人手工点的库方法。账本里 action=rollback 且
  // gates 含 rollback_requested 的行，是「点名撤销」的唯一入口：下一轮 tick 看见就执行，
  // 执行结果另写一条 gates=lifecycle_rollback 的账本（rollbackSoulPersona 自己写）。
  // 没有请求就不碰任何条目——禁止把「能回滚」做成「每轮自动回滚最近一次写入」。
  if (typeof store.rollbackSoulPersona === "function") {
    const requested = recentLedger.filter(
      (e) => e.action === "rollback" && (e.gates ?? []).includes("rollback_requested") && typeof e.itemId === "string" && e.itemId !== "",
    );
    const done = new Set(
      recentLedger
        .filter((e) => e.action === "rollback" && (e.gates ?? []).includes("lifecycle_rollback"))
        .map((e) => e.itemId),
    );
    const pending = [...new Set(requested.map((e) => e.itemId as string).filter((id) => !done.has(id)))];
    if (pending.length > 0) {
      const rolled = await Promise.resolve(
        store.rollbackSoulPersona(deps.tenant, pending, { now, reason: "生命周期执行点名回滚", gate: "lifecycle_rollback" }),
      );
      report.alerts = [
        ...(report.alerts ?? []),
        {
          code: "rollback_applied",
          class: "control",
          detail: `点名回滚 ${pending.length} 条：restored=${rolled?.restored ?? 0} removed=${rolled?.removed ?? 0} skipped=${rolled?.skipped ?? 0}`,
          records: pending.length,
          admitted: rolled?.restored ?? 0,
          updated: rolled?.removed ?? 0,
        },
      ];
      const fresh = typeof store.listSoulPersona === "function" ? ((await store.listSoulPersona(deps.tenant)) ?? []) : [];
      for (const id of pending) {
        const next = fresh.find((i) => i.itemId === id);
        if (next) map.set(id, { ...next });
        else map.delete(id);
      }
    }
  }
  // 告警抑制：alert 账本此前每 tick 写一条（生产同一租户 10 分钟一条，48 条同一句），
  // 而唯一读者只打日志——既是噪声，也看不出「已经持续多久」。同一 code 在 6h 内已有
  // alert 账本时只更新 report.alerts（本轮实况），不再追加账本行；跨窗口仍会留续报。
  const ALERT_SUPPRESS_HOURS = 6;
  const alertSuppressSince = new Date(Date.parse(now) - ALERT_SUPPRESS_HOURS * 3_600_000).toISOString();
  // P0-2：抑制判据改成「按 code 查库最近 6h」，不再扫最近 200 行账本。
  // 200 行在生产只覆盖约 3.6h（reject 行占满窗口），短于 6h 抑制窗，同一 code 13h 落 14 条。
  // store 缺该方法（或查库抛错）时才回退旧窗口扫描，保住测试替身与降级后端。
  const alertRecentlyLogged = async (code: string): Promise<boolean> => {
    if (typeof store.hasSoulAlertSince === "function") {
      try {
        return Boolean(await Promise.resolve(store.hasSoulAlertSince(deps.tenant, code, alertSuppressSince)));
      } catch (err) {
        deps.logger?.warn?.(
          `[soul-worker] alert lookup failed (fallback to ledger window): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    const sinceMs = Date.parse(now) - ALERT_SUPPRESS_HOURS * 3_600_000;
    return recentLedger.some((e) => {
      if (e.action !== "alert" || !(e.gates ?? []).includes(code)) return false;
      const at = Date.parse(e.at);
      return Number.isFinite(at) ? at > sinceMs : true;
    });
  };
  if (deps.trigger === "lifecycle") {
    const lastRun = recentLedger.find((e) => e.action === "cadence");
    if (lastRun) {
      const hours = (Date.parse(now) - Date.parse(lastRun.at)) / 3_600_000;
      if (Number.isFinite(hours) && hours < cfg.updateIntervalHours) {
        cadenceSkipped = `距上轮整合 ${hours.toFixed(1)}h < ${cfg.updateIntervalHours}h`;
      }
    }
  }
  if (cadenceSkipped) report.cadenceSkipped = cadenceSkipped;

  // 1c) 事件层：L0 真实对话 → 分歧/纠正/拍板/取舍（确定性挖掘，零 LLM）。
  // 为什么要这一层：L1 摘要把「谁说的、原话是什么」洗掉了，只剩下抽象的「倾向」；
  // 人格要的恰恰是「他在哪次冲突里站了哪边、为此放弃了什么」。identity/values/narrative
  // 的准入资格由此而来（gates 的 episode_missing 门），voice 的 few-shot 也从这里取。
  const episodeIds = new Set<string>();
  const voiceRecords = new Map<string, string>();
  let episodePool: SoulEpisode[] = [];
  /** 本 tick 真正新入库的事件（3c 事件史续命用；不能拿整个窗口，否则旧事件会每 tick 续一次命）。 */
  let tickFreshEpisodes: SoulEpisode[] = [];
  // P2-E：person_key → 展示名。human 层条目挂人时写进 meta.person.displayName（回显/审计用），
  // 由事件解析与本轮 store.listSoulPersons 共同填充；拿不到就只写 key。
  const personNamesByKey = new Map<string, string>();
  // 有旁人的会话（团队频道/群）＝公开场：同一个错在那里被指出是害羞，私聊里是愧疚。
  // 用会话里真实的 team 消息判定，不要求他的原话自己写出「当众」。
  const publicSessions = new Set<string>();
  /**
   * 本轮被事件史写过的条（admit/update 都算）。3d 的同对象上限判定要在续命之后统一重判，
   * 判定结果也要能说清是「新长出来的」还是「续命把序改了」——所以这里先记 id，不记原因。
   */
  const touchedByHistory = new Set<string>();
  /** itemId → 本轮为它写下的账本行（3d 撤回时一并撤掉，别让账本单方面宣布它存在过）。 */
  const touchEntries = new Map<string, SoulLedgerEntry>();
  /**
   * 本轮写入的来路。a3r3：同一 tick 里「先 admit 再被 cap 取代」有两个源——事件史、候选过门；
   * 走到 consolidate 时已经分不清这条是本轮新写的还是库里存量，于是账本出现
   * 「valid_from == valid_to == created_at」这种从没成为活事实的行（生产 11-21 三例）。
   * 这里只记来路，判定仍统一在 3d 与 consolidate 两处。
   */
  const personaDisposition = new Map<string, "history" | "revive" | "merge" | "capped">();
  // A2r6/a3r6（2026-11-23）：embedding_meta 的 key 全库一份，而下面这几个水位是「每租户一份」语义。
  // 生产实测（只读 SQL，2026-11-23T05:07Z）：soul.soul.signalWatermark 只有一个值
  // 2026-11-22T20:45:59.488Z —— 恰是 agt-2m7buribzz 的 l1_records 最大 created_time；
  // 全库 7 个有 valence 的租户共用它，其余租户（agt-h6dp2dvr4a 06:55、agt-fa0u5mi7x4 06:30、
  // agt-dofal7hgfe 11-10、agt-bbr29z58s2 11-10）的行全部 created_time < 水位 ⇒ 永久判成「已消费」，
  // 心境再也不吸收自己的信号（它们的 soul_state.sample_count 至今是 0）。
  // 现在把租户三段拼进 key。缺该租户水位时按「没有水位」处理：退回窗口语义补跑一次
  // （最多 200 条、约 96 小时窗），代价是一次重复记功、由半衰期收回，收益是别的租户不再被永久饿死。
  // 旧键 soul.soul.signalWatermark 原样留在库里作历史记录，不删也不读（读它会立刻把泄漏带回来）。
  const tenantScope = [deps.tenant.teamId, deps.tenant.userId, deps.tenant.agentId]
    .map((part) => String(part ?? "").replace(/[^A-Za-z0-9_.-]/gu, "_"))
    .join(":");
  const scopedMetaGet = async (name: string): Promise<string> => {
    if (typeof store.soulMetaGet !== "function") return "";
    return String((await Promise.resolve(store.soulMetaGet(`${name}.${tenantScope}`))) ?? "");
  };
  const scopedMetaSet = async (name: string, value: string): Promise<void> => {
    if (typeof store.soulMetaSet !== "function") return;
    await Promise.resolve(store.soulMetaSet(`${name}.${tenantScope}`, value));
  };
  try {
    // S10：清库水位（一次写死、只读不改）。派生只吃水位之后的 L0——否则重生首个 tick
    // 会把旧对话重抽成事件，当天就复活旧人格（spec §8）。
    const episodeWatermark =
      typeof store.soulMetaGet === "function"
        ? await Promise.resolve(store.soulMetaGet("episodeWatermark"))
        : undefined;
    const l0 = deps.recentL0
      ? await deps.recentL0()
      : typeof store.recentL0Messages === "function"
        ? ((await Promise.resolve(
            store.recentL0Messages(deps.tenant, {
              sinceDays: cfg.episodeWindowDays,
              maxMessages: cfg.maxEpisodeMessages,
              nowIso: now,
              ...(episodeWatermark ? { sinceIso: episodeWatermark } : {}),
            }),
          )) ?? [])
        : [];
    for (const row of l0 as Array<{ session_id?: string; role?: string; message_text?: string }>) {
      if (row.role !== "user") continue;
      if (!/^\s*Team message from/iu.test(String(row.message_text ?? ""))) continue;
      if (row.session_id) publicSessions.add(row.session_id);
    }
    // B4（ADR-0036）：事件发现换成一次 LLM 判读。规则链照旧跑（它那几十条槽位是多轮生产
    // 校准出来的），判读只负责两件事：词表外但明显是行为证据的发言也进池；规则判错 kind 的改回来。
    // 只增不改删——判读不能撤销规则已接受的事件，否则等于抽掉刚接好的行为证据注入面（ADR-0033）。
    //
    // 游标「尝试即推进」：判读抛错也把游标推到本批末尾。否则一条判读不了的轮次会把发现永久
    // 卡在原地（每 tick 重试同一批），代价是这一批退回今天的规则行为——少记几条，而不是停摆。
    let discoveryOverrides: Map<string, KindOverride> | undefined;
    if (deps.episodeDiscovery) {
      try {
        const cursor = parseDiscoveryCursor(await scopedMetaGet("episodeDiscoveryCursor"));
        const turns = collectDiscoveryTurns(l0, {
          ...(cursor ? { after: cursor } : {}),
          maxTurns: deps.episodeDiscoveryMaxTurns ?? EPISODE_DISCOVERY_MAX_TURNS,
        });
        if (turns.length === 0) {
          report.episodeDiscovery = { turns: 0, judged: 0, invalid: 0, skipped: "no_turn" };
        } else {
          // 游标在**外呼之前**推进：判读是增强，不是前置。挂在后面推进的话，一条判读不了的
          // 轮次会让下一 tick 重试同一批、永远卡在原地（ADR-0036 决定 5 的「尝试即推进」）。
          // 代价仅是这一批退回今天的规则行为——少记几条，而不是停摆。
          await scopedMetaSet("episodeDiscoveryCursor", formatDiscoveryCursor(turns[turns.length - 1]));
          const judged = await deps.episodeDiscovery(turns);
          discoveryOverrides = toKindOverrides(judged);
          report.episodeDiscovery = {
            turns: turns.length,
            judged: judged.judgements.length,
            invalid: judged.invalid,
          };
        }
      } catch (err) {
        // 判读是增强，不是前置：失败只降级成纯规则发现，绝不阻断本轮人格维护。
        deps.logger?.warn?.(
          `[soul-worker] episode discovery failed (fallback to rules): ${err instanceof Error ? err.message : String(err)}`,
        );
        report.episodeDiscovery = { turns: 0, judged: 0, invalid: 0, skipped: "failed" };
        discoveryOverrides = undefined;
      }
    } else {
      report.episodeDiscovery = { turns: 0, judged: 0, invalid: 0, skipped: "no_runner" };
    }
    const minedEpisodes = mineEpisodes(l0, cfg, {
      windowDays: cfg.episodeWindowDays,
      ...(discoveryOverrides && discoveryOverrides.size > 0 ? { kindOverrides: discoveryOverrides } : {}),
    });
    // 判侧票是一次性证据（G3）：只有「本轮真正新入库」的事件才配投票。
    // mineEpisodes 每 tick 都会把整个窗口重算一遍，若直接把 minedEpisodes.episodes 喂给判侧，
    // 同一批事件会被反复投票 → 净票翻倍、漂移被同一批证据反复推。故先快照已存在的事件 id，
    // 差集才是本轮新增；窗口内但已投过的只记 skipped_repeat，不进应用票数。
    const knownEpisodeIds =
      typeof store.listSoulEpisodes === "function"
        ? new Set(
            (
              (await Promise.resolve(
                store.listSoulEpisodes(deps.tenant, { includeArchived: true, limit: 2000 }),
              )) ?? []
            ).map((ep) => ep.episodeId),
          )
        : new Set<string>();
    // B1：cap 是「每会话每 tick 新增」，不是扫描期截断。先算出本轮真正的新事件，再按
    // 每会话配额挑一批入库；落选的留在窗口里等下一 tick（episodeId 确定性，重算不会重复）。
    const freshAll = minedEpisodes.episodes.filter((ep) => !knownEpisodeIds.has(ep.episodeId));
    const fresh = capFreshEpisodesPerSession(freshAll, EPISODE_PER_SESSION_PER_TICK);
    // P2-E：事件挂人——身份优先取 L0 的真列（user_id → platform=tdai，强证据），
    // 只有老行没带出身份时才回退到 participants 的展示名（历史数据只有名字可查）。
    // 两条路径都 fail-open：解析不出来就写空名单，绝不阻断事件落库。
    // P2-E2：名字回退只复用、不新建。身份的唯一强证据是 L0 的 user_id（平台 id 路径）；
    // 光一个展示名（「Lead」「何晨」这种）既可能是别人的称呼、也可能是配置里填的通用词，
    // 拿它去建人只会往 soul_person 里灌垃圾行，而且第二天按人过滤就会命中这些垃圾。
    // 所以名字这条路只在「租户里已经有人叫这个名/这个别名、且唯一」时才复用，其余一律不挂人。
    const soulPersons: SoulPerson[] = [];
    if (typeof store.listSoulPersons === "function") {
      try {
        for (const p of (await Promise.resolve(store.listSoulPersons(deps.tenant))) ?? []) {
          soulPersons.push(p);
          personNamesByKey.set(p.personKey, p.displayName);
        }
      } catch (err) {
        deps.logger?.warn?.(`[soul-worker] listSoulPersons failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    const personByName = new Map<string, { key: string; displayName: string } | null>();
    const lookupEpisodePersonByName = async (
      displayName: string,
    ): Promise<{ key: string; displayName: string } | null> => {
      const cached = personByName.get(displayName);
      if (cached !== undefined) return cached;
      const want = normalizePersonName(displayName);
      const hits =
        want === ""
          ? []
          : soulPersons.filter(
              (p) =>
                normalizePersonName(p.displayName) === want ||
                (p.aliases ?? []).some((alias) => normalizePersonName(alias) === want),
            );
      // 0 条 = 没这个人；>1 条 = 分不清是谁。两种都不挂人，绝不新建。
      const hit = hits.length === 1 ? { key: hits[0].personKey, displayName: hits[0].displayName || displayName } : null;
      personByName.set(displayName, hit);
      if (hit && hit.displayName !== "") personNamesByKey.set(hit.key, hit.displayName);
      return hit;
    };
    // 同一 tick 内同一个平台 id 只解析一次：否则同一个人会被重复查库，多事件并发时还会各建一行。
    const personByPlatformId = new Map<string, { key: string; displayName: string } | null>();
    const resolveEpisodePersonByPlatform = async (
      platformId: string,
      displayName: string,
    ): Promise<{ key: string; displayName: string } | null> => {
      const cached = personByPlatformId.get(platformId);
      if (cached !== undefined) return cached;
      try {
        // 展示名只是标签：有平台 id 时先按 id 命中；名字唯一命中则把 id 补绑到旧行，
        // 让「历史按名字建的人」与「新事件按 id 解析的人」收敛成同一行。
        // 历史事件里可能已经浸进了角色词（旧数据 speaker.displayName=「用户」），
        // 这里再剥一次，避免按平台 id 建出叫「用户」的人。
        const safeName = normalizePersonNameCandidate(displayName) ?? "";
        const person = await resolvePerson(store as unknown as IMemoryStore, deps.tenant, {
          platform: EPISODE_SPEAKER_PLATFORM,
          platformId,
          ...(safeName !== "" ? { displayName: safeName } : {}),
        });
        const hit = { key: person.personKey, displayName: person.displayName || safeName };
        personByPlatformId.set(platformId, hit);
        if (hit.displayName !== "") personNamesByKey.set(hit.key, hit.displayName);
        return hit;
      } catch (err) {
        deps.logger?.warn?.(
          `[soul-worker] resolvePerson(${EPISODE_SPEAKER_PLATFORM}:${platformId}) failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
        );
        personByPlatformId.set(platformId, null);
        return null;
      }
    };
    for (const ep of fresh) {
      const keys: string[] = [];
      const hinted = personsForEpisode(ep.participants, ep.speaker);
      if (hinted.platformId) {
        // 有真实身份就只走平台 id 一条路：名字在这条路上只是展示标签，不参与归属。
        const person = await resolveEpisodePersonByPlatform(hinted.platformId, ep.speaker?.displayName ?? "");
        if (person) keys.push(person.key);
      } else {
        for (const name of hinted.names) {
          const person = await lookupEpisodePersonByName(name);
          if (person) keys.push(person.key);
        }
      }
      // 0 个 / ≥2 个都照实写：事件可以同时涉及两个人，这里不做归属猜测（归属在候选聚合侧判断）。
      ep.persons = [...new Set(keys)];
    }
    let inserted = 0;
    if (fresh.length > 0 && typeof store.commitSoulEpisodes === "function") {
      const res = await Promise.resolve(store.commitSoulEpisodes(deps.tenant, fresh));
      inserted = res?.inserted ?? 0;
    }
    report.episodeCapSkipped = freshAll.length - fresh.length;
    const since = new Date(Date.parse(now) - cfg.episodeWindowDays * 86_400_000).toISOString();
    episodePool =
      typeof store.listSoulEpisodes === "function"
        ? ((await Promise.resolve(store.listSoulEpisodes(deps.tenant, { since, limit: 500 }))) ?? [])
        : minedEpisodes.episodes;
    // 事件是「按当前判据从语料重算」的派生视图，不是不可变事实（账本才是）。
    // 旧检测器把注入体/任务书当成他的发言、或把「先A再B」当取舍写下的行，
    // 必须随判据一起退场，否则它们会长期充当他的情绪对象与心境来源。
    // 只清理 affect_source=lexicon 且落在本轮窗口内的行；LLM 候选与窗口外历史不动。
    let purged = 0;
    if (typeof store.deleteSoulEpisodes === "function") {
      const windowStart = Date.parse(now) - cfg.episodeWindowDays * 86_400_000;
      const keep = new Set(minedEpisodes.episodes.map((ep) => ep.episodeId));
      const stale = episodePool
        .filter((ep) => (ep.affectSource ?? "lexicon") === "lexicon")
        .filter((ep) => Date.parse(ep.at) >= windowStart && !keep.has(ep.episodeId))
        .map((ep) => ep.episodeId);
      if (stale.length > 0) {
        const res = await Promise.resolve(store.deleteSoulEpisodes(deps.tenant, stale));
        // S3：删除已改为归档，计数读 archived；兼容旧返回字段。
        purged = res?.archived ?? res?.deleted ?? 0;
        const gone = new Set(stale);
        episodePool = episodePool.filter((ep) => !gone.has(ep.episodeId));
      }
    }
    // fresh 已在本 tick 入库（只含选中的那批）；未入选的留给下一 tick，不投票。
    tickFreshEpisodes = fresh;
    const freshEpisodes = fresh;
    const repeatEpisodes = minedEpisodes.episodes.length - freshAll.length;
    for (const q of minedEpisodes.voiceQuotes) {
      if (q.recordId) voiceRecords.set(q.recordId, q.text);
    }
    for (const ep of episodePool) episodeIds.add(ep.episodeId);
    const byKind: Record<string, number> = {};
    for (const ep of episodePool) byKind[ep.kind] = (byKind[ep.kind] ?? 0) + 1;
    report.episodes = {
      mined: minedEpisodes.episodes.length,
      inserted,
      available: episodePool.length,
      byKind,
      ...(purged > 0 ? { purged } : {}),
    };
    // P2 §4.4：关系状态写者。输入就是本 tick 的 episodePool（不再查一次库）；
    // 只对「恰好涉及一个人」的事件归属，同一事件重放不重复累加（evidence 幂等）。
    // 这是真实维护路径：runSoulMaintenanceTick → runSoulMaintenance → 这里。
    // 失败只 warn 不阻断本轮人格/卡落库——状态层是派生视图，下一 tick 会重算；
    // 但必须留 warn，让「表里没有行」能区分「没跑」与「跑失败」。
    if (typeof store.upsertSoulPersonState === "function") {
      try {
        report.personState = await runPersonStateMaintenance({
          store,
          tenant: deps.tenant,
          episodes: episodePool,
          now,
          ...(deps.logger ? { logger: deps.logger } : {}),
        });
      } catch (err) {
        deps.logger?.warn?.(
          `[soul-worker] person-state 写入失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    // P2 §10.8 / t13：确定性补事件。旧关系行（distiller 只带 quote+record_id）里有一批引文
    // 在 L0 是逐字原话、只是当时没建事件——补一条 chat 事件（证据 = 该 L0 行，quote 逐字）后，
    // 同一 tick 的回指就能链上。只建 L0 已有的原话，不调模型；多命中/零命中一律不建。
    // 放在回指之前、关系状态写者之后：本 tick 新写的关系边也进同一轮判定。
    if (typeof store.provisionSoulRelationEvents === "function") {
      try {
        const provision = await runRelationEventProvision({
          store,
          tenant: deps.tenant,
          now,
          ...(deps.logger ? { logger: deps.logger } : {}),
        });
        if (provision) report.relationProvision = provision;
      } catch (err) {
        deps.logger?.warn?.(
          `[soul-worker] relation-provision 失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    // P2 §10.8：关系边 event_id 回指。旧关系行只有 quote+record_id，不猜；唯一命中才写
    // event_id，零命中/多命中标 unverifiable（保留事实、不进卡）。放在关系状态写者之后：
    // 本 tick 由 distiller 新写的关系边也一并进入判定。幂等（已判定的行不再扫）。
    if (typeof store.backfillSoulPersonRelationEventIds === "function") {
      try {
        const backfill = await runRelationEventBackfill({
          store,
          tenant: deps.tenant,
          now,
          ...(deps.logger ? { logger: deps.logger } : {}),
        });
        if (backfill) report.relationBackfill = backfill;
      } catch (err) {
        deps.logger?.warn?.(
          `[soul-worker] relation-backfill 失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    // P0-1 stats 接线：挖掘侧口径（落库前）与库内口径（episodes.byKind）分开报，
    // 否则「挖到 12 条只落 3 条」在观测面上会被合并成同一个数字。
    report.episodeCandidates = minedEpisodes.stats.candidates;
    report.personaCandidates = minedEpisodes.stats.personaCandidates;
    report.byKind = { ...minedEpisodes.stats.byKind };
    report.contextOnly = minedEpisodes.stats.contextOnly;
    report.llmJudged = minedEpisodes.stats.llmJudged;
    report.llmAdded = minedEpisodes.stats.llmAdded;
    report.llmKindChanged = minedEpisodes.stats.llmKindChanged;
    // S4：特质层——六轴 state 只由「本轮新增 episode 的显式行为票」推动（G3），
    // 标签是方向视图（不存独立权重）。判侧缺席就如实标注，绝不用词面相似伪造漂移。
    if (typeof store.readSoulTraitState === "function") {
      try {
        const prevTrait = await Promise.resolve(store.readSoulTraitState(deps.tenant));
        // D3：表单特质 → seedState（两栏「你设定的 / 它现在」的左栏来自这里）。
        // 表单没给特质时才回退到上次 seedState；绝不拿漂移后的 state 冒充设定。
        const seedProfile = deps.readAgentProfile
          ? await deps.readAgentProfile(deps.tenant.agentId).catch(() => null)
          : null;
        const seedTraits = seedProfile?.traits ?? [];
        const seedState: AxisVector =
          seedTraits.length > 0 ? seedStateFromSeeds(seedTraits) : (prevTrait?.seedState ?? emptyAxisVector());
        // 没有历史 state 时，当前状态从「你设定的」出发：否则新 agent 一出生就和设定不一致，
        // drifted 在还没发生任何漂移时就是 true（审墨 2026-11-07：seed≠0 而 axis 全 0）。
        let traitState: AxisVector = prevTrait?.state ?? seedState;
        // P0-③ 写侧衰减（audit：driftTraits 只有「净票 → tanh → maxStep → L1」，整份算法没有时间项，
        // 一次强刺激把某轴推走之后没有任何项把它拉回来，性格只能单向漂移）。
        //
        // 为什么在写侧、不在读侧：若库里存「累积原始值」而衰减只在读侧乘因子，每次新漂移都会把
        // updatedAt 刷新、因子回到 1，于是任意活跃租户的六轴永远停在饱和值——等于不回归，正是现病灶。
        // 反过来两侧都不衰减，累积值会一直停在最后一次写入的时刻，静默期里看不出任何回归。
        // 正解是每次写之前先把上一份 state 按 (now - prevTrait.updatedAt) 向 seedState 衰减，
        // 再叠加本轮漂移、写回落库：库里的值恒等于「到此刻为止已含衰减的真实状态」，
        // 读侧直接读、不再乘因子，不会二次衰减。
        const homeo = decayTraitsTowardSeed(traitState, seedState, {
          now,
          updatedAt: prevTrait?.updatedAt ?? null,
        });
        traitState = homeo.state;
        traitStateForMood = traitState;
        const homeoReport: NonNullable<SoulWorkerReport["traitHomeostasis"]> = {
          applied: homeo.applied,
          factor: Number(homeo.factor.toFixed(6)),
          elapsedDays: Number(homeo.elapsedDays.toFixed(6)),
        };
        report.traitHomeostasis = homeoReport;
        traitDeclaredForMood = seedTraits.length > 0;
        const seedChanged =
          !prevTrait ||
          JSON.stringify(prevTrait.seedState) !== JSON.stringify(seedState);
        let labels =
          typeof store.listSoulTraitLabels === "function" ? ((await Promise.resolve(store.listSoulTraitLabels(deps.tenant))) ?? []) : [];
        // 首次落 18 条种子：标签库必须有方向载荷，否则投影永远是空的。
        // S10 修订：evidence 只给表单真正选中的种子——没设过特质的租户不该在卡里凭空宣告性格。
        if (labels.length === 0 && typeof store.commitSoulTraitLabels === "function") {
          labels = seedLabelRows(SEED_LABELS, now, { declared: seedTraits.map((s) => s.label) });
          await Promise.resolve(store.commitSoulTraitLabels(deps.tenant, labels));
        }
        // 标签退役：只在有写入器时跑；幂等（已 dormant 的行不会被重复选中）。
        // 优先有条件写：标签按 team 存、同队多 agent 共享，整行 upsert 会把别的 agent
        // 刚复活的 status 改回 dormant 并倒退 last_seen（复核 r40-a1 攻 attacked ②）。
        const staleLabels = planStaleLabels(labels, now);
        if (staleLabels.length > 0) {
          let retiredCount = 0;
          if (typeof store.dormantSoulTraitLabels === "function") {
            const res = await Promise.resolve(
              store.dormantSoulTraitLabels(deps.tenant, staleLabels.map((r) => r.label), {
                now,
                idleDays: TRAIT_LABEL_RETIRE_DAYS,
              }),
            );
            retiredCount = Number(res?.retired ?? 0);
          } else if (typeof store.commitSoulTraitLabels === "function") {
            await Promise.resolve(store.commitSoulTraitLabels(deps.tenant, staleLabels));
            retiredCount = staleLabels.length;
          }
          for (const row of staleLabels) {
            const cur = labels.find((l) => l.label === row.label);
            if (cur) cur.status = row.status;
          }
          report.labelsRetired = retiredCount;
          if (retiredCount > 0) {
            deps.logger?.info?.(
              `[soul-trait] retired ${retiredCount} stale label(s) for ${deps.tenant.teamId}/${deps.tenant.agentId}: ${staleLabels.map((r) => r.label).join("/")}`,
            );
          }
        }
        // 只喂本轮真正新入库的事件（G3 同源），窗口内已投过的只记 skipped_repeat：
        // 票是一次性证据，同一事件不该每 tick 重投一次。
        const newEpisodes = freshEpisodes;
        if (repeatEpisodes > 0) {
          deps.logger?.info?.(
            `[soul-trait] skipped_repeat=${repeatEpisodes} 票只算本轮新增 ${newEpisodes.length} 条（窗口内老事件不重投）`,
          );
        }
        let stateWritten = false;
        // 判侧三态：没配 provider=no_trait_judge；有 provider 但本轮无新增事件=no_new_episode；
        // provider 抛错、或零票且 invalid>0（原始输出非空却一条也没解析出来）=judge_failed。
        const judgeRes =
          deps.traitJudge && newEpisodes.length > 0 ? await traitJudgeOnce(deps.traitJudge, newEpisodes) : null;
        if (judgeRes && !judgeRes.ok) {
          report.traitSkipped = "judge_failed";
          report.trait = traitReportOf(traitState, null);
          deps.logger?.warn?.(
            `[soul-trait] judge_failed ${judgeRes.reason}（episodes=${newEpisodes.length}，本轮不写 state、不动标签）`,
          );
        } else if (judgeRes && judgeRes.ok) {
          const judged = judgeRes.value;
          const drift = driftTraits(traitState, judged.votes, {
            newEpisodeIds: newEpisodes.map((ep) => ep.episodeId),
          });
          // P1（r7a5）：位移有三种来源——步长（delta）、入口 L1 归一（entryDelta）、末尾 L1 等比缩放（l1Delta）。
          // 只数 delta 会让「被缩放带动改变了轴值」的轴在 journal、账本、报告里全部消失（r41 实测 warmth/stability）。
          const movedAxes = drift.axes.filter(
            (a) => a.delta !== 0 || (a.entryDelta ?? 0) !== 0 || (a.l1Delta ?? 0) !== 0,
          );
          // S8 D10：漂移观测喂给 journal（生命周期线程写、召回线程读；不新开日志通道）。
          recordSoulDrift(
            deps.tenant,
            { changed: movedAxes.length, rejected: drift.rejected },
            now,
          );
          // 坏提案（解析器里静默 invalid += 1）要有可查计数：否则「标签没长」分不清是判侧没产票还是产了被挡。
          // 与候选拒收、label_* 同口径（同一天/码/层聚合，落 soul_gate_stats），不逐条写账本。
          const proposalBumps = traitProtocolGateBumps(judged, { day: now.slice(0, 10), at: now, layer: "identity" });
          if (proposalBumps.length > 0 && typeof store.bumpSoulGateStats === "function") {
            await Promise.resolve(store.bumpSoulGateStats(deps.tenant, proposalBumps));
          }
          const lab = resolveLabelProposals(judged.labelProposals, labels, { now });
          // 标签提案被拒要有可查记录：否则「标签没长」分不清是判侧没产票还是产了被挡。
          // 与候选拒收同口径（P0-2）——按 (day, code, layer) 聚合，不逐条写账本。
          if (lab.rejected.length > 0 && typeof store.bumpSoulGateStats === "function") {
            const day = now.slice(0, 10);
            await Promise.resolve(
              store.bumpSoulGateStats(
                deps.tenant,
                lab.rejected.map((r) => ({ day, code: `label_${r.reason}`, layer: "identity" as const, count: 1, at: now })),
              ),
            );
          }
          const labelRows = [...lab.admitted, ...lab.updated];
          if (labelRows.length > 0 && typeof store.commitSoulTraitLabels === "function") {
            await Promise.resolve(store.commitSoulTraitLabels(deps.tenant, labelRows));
          }
          if (drift.changed && typeof store.writeSoulTraitState === "function") {
            await Promise.resolve(store.writeSoulTraitState(deps.tenant, { state: drift.state, seedState, updatedAt: now }));
            // E5：drift 是「轴值从旧到新」的变更，before 必须是漂移前的同轴值——
            // 否则账本里这一行只有 after_hash，事后追不回「从哪走到哪」。
            const prevTraitState = traitState;
            traitState = drift.state;
            traitStateForMood = traitState;
            stateWritten = true;
            // 判据 6：每次真实位移都要能从账本追回净票与步长。
            for (const ax of movedAxes) {
              const synthetic: PersonaItem = {
                itemId: `trait:${ax.axis}`,
                layer: "identity",
                // 三个位移分量分开写：只写 step 会让「被 L1 缩放带着动」的轴在账本里看不出动因。
                text:
                  `axis ${ax.axis} net=${ax.net} delta=${ax.delta.toFixed(4)}` +
                  ((ax.entryDelta ?? 0) !== 0 ? ` entry=${ax.entryDelta!.toFixed(4)}` : "") +
                  ((ax.l1Delta ?? 0) !== 0 ? ` l1=${ax.l1Delta!.toFixed(4)}` : "") +
                  ` state=${traitState[ax.axis].toFixed(4)}`,
                state: "active",
                weight: Math.abs(traitState[ax.axis]),
                evidenceIds: [...new Set(judged.votes.filter((v) => v.axis === ax.axis).map((v) => v.episodeId))],
                evidenceDays: [],
                evidenceOrigins: ["episode"],
                createdAt: now,
                updatedAt: now,
                lastEvidenceAt: now,
              };
              // 入口 Σ 超 L1 时，同一轮里既缩了 state 又落了位移，账本要能看出这两件事同时发生，
              // 否则事后只看到 Δ 对不上 Σ≤0.5 的约束。
              const l1Note = drift.l1Clamped ? "（入口 Σ 超限已归一）" : "";
              // before 用漂移前的同轴值构造同一 itemId 的合成条目：
              // 哈希只比「同一条目上一版 vs 这一版」，改成另一个 itemId 就永远对不上。
              const prevSynthetic: PersonaItem = {
                ...synthetic,
                text: `axis ${ax.axis} state=${prevTraitState[ax.axis].toFixed(4)}`,
                weight: Math.abs(prevTraitState[ax.axis]),
              };
              // 原因串按实际动因拼：净票推的、入口归一的、末尾缩放带动的，三者分开写，
              // 否则「净票 0 但轴值变了」的账本行看起来像是凭空漂移。
              const parts = [
                `净票 ${ax.net}`,
                ...(ax.delta !== 0 ? [`步长 Δ${ax.delta.toFixed(4)}`] : []),
                ...((ax.entryDelta ?? 0) !== 0 ? [`入口归一 Δ${ax.entryDelta!.toFixed(4)}`] : []),
                ...((ax.l1Delta ?? 0) !== 0 ? [`L1 缩放 Δ${ax.l1Delta!.toFixed(4)}`] : []),
              ];
              ledger.push(
                ledgerOf(
                  prevSynthetic,
                  synthetic,
                  now,
                  deps.trigger,
                  "drift",
                  `特质漂移 ${ax.axis}: ${parts.join(" ")}${l1Note}`,
                  [`trait_protocol:${TRAIT_PROTOCOL_VERSION}`, ...(drift.l1Clamped ? ["trait_l1"] : [])],
                ),
              );
            }
          }
          report.trait = {
            changed: drift.changed,
            votes: drift.votes,
            rejectedVotes: drift.rejected,
            applied: drift.votes,
            rejected: drift.rejected,
            deltas: movedAxes.map((a) => ({ axis: a.axis, delta: Number((a.delta + (a.entryDelta ?? 0) + (a.l1Delta ?? 0)).toFixed(4)) })),
            l1Clamped: drift.l1Clamped,
            stateL1: Number(l1Norm(traitState).toFixed(4)),
            axes: drift.axes.map((a) => ({ axis: a.axis, net: a.net, delta: a.delta, ...(a.reason ? { reason: a.reason } : {}) })),
            labels: { admitted: lab.admitted.length, merged: lab.merged.length, rejected: lab.rejected.length },
          };
          // 判侧实况一行到底：采用/挡下多少票、真正位移了几轴、标签进/并/拒各几条。
          deps.logger?.info?.(
            `[soul-trait] trait=${drift.votes}/${drift.rejected} 票=${judged.votes.length}(invalid=${judged.invalid}) 位移=${movedAxes.length}轴 labels=${lab.admitted.length}/${lab.merged.length}/${lab.rejected.length} l1Clamped=${drift.l1Clamped}`,
          );
        } else {
          report.traitSkipped = deps.traitJudge ? "no_new_episode" : "no_trait_judge";
          report.trait = traitReportOf(traitState, null);
        }
        // 表单改了特质、本轮又没有漂移时也要落 seedState——否则「你设定的」永远停在旧值。
        if (!stateWritten && seedChanged && typeof store.writeSoulTraitState === "function") {
          await Promise.resolve(store.writeSoulTraitState(deps.tenant, { state: traitState, seedState, updatedAt: now }));
          stateWritten = true;
          // a1r3-F5：这一分支只把种子重新归了一次，轴值没有任何净票位移，但 updated_at 会被刷新成 now。
          // 不落账本的话，读者只能看到「这一行刚更新过」，分不清「刚漂过」和「只是种子重新归了一次」
          // （生产 agt-3i8k22f496 就是这样：Σ=0.4998 的纯种子归一，账本 trait: 行 0 条）。
          // 落一条 trait:seed 把两件事分开：trait:<轴> 的 drift 行才叫漂移，trait:seed 叫归一。
          // 记一条而不是六条：这次变更是「整套种子换了一遍」，不是六个独立的人格条目变更。
          const summaryOf = (v: AxisVector | undefined): string =>
            SOUL_AXES.map((ax) => `${ax}=${typeof v?.[ax] === "number" ? (v[ax] as number).toFixed(4) : "absent"}`).join(" ");
          const synthetic: PersonaItem = {
            itemId: "trait:seed",
            layer: "identity",
            text: `seed ${summaryOf(traitState)}`,
            state: "active",
            weight: Number(SOUL_AXES.reduce((s, ax) => s + Math.abs(traitState[ax]), 0).toFixed(4)),
            evidenceIds: [],
            evidenceDays: [],
            evidenceOrigins: ["soul"],
            createdAt: now,
            updatedAt: now,
            lastEvidenceAt: now,
          };
          ledger.push(
            ledgerOf(
              prevTrait
                ? { ...synthetic, text: `seed ${summaryOf(prevTrait.state)}`, weight: 0, createdAt: prevTrait.updatedAt, updatedAt: prevTrait.updatedAt }
                : undefined,
              synthetic,
              now,
              deps.trigger,
              "trait_normalized",
              `种子归一：表单改了特质，轴值按新种子重算（无净票位移）。before { ${summaryOf(prevTrait?.state)} } after { ${summaryOf(traitState)} }`,
              [`trait_protocol:${TRAIT_PROTOCOL_VERSION}`],
            ),
          );
        }
        // 静默期回写：本轮没有漂移、种子也没改，但时间项确实把值拉动了——不写库的话，
        // 静默 100 天库里的值还停在上次写入那一刻，「回归」只活在这一次内存计算里，
        // 下一个 tick 又从同一个旧锚点重算，库里永远看不出变化。
        // 幂等：decay 以 updatedAt 为锚，连续两次 tick 之间 elapsed 极短，二次回写的值几乎不变
        // （4 位小数下常常相等，连写都不会触发），不会指数塌陷。
        // 不写 persona 账本：这不是人格条目的变更，只是同一份事实的时间投影（账本只记「发生过什么」）。
        if (
          !stateWritten &&
          homeo.applied &&
          typeof store.writeSoulTraitState === "function" &&
          traitAxesMoved(homeo.state, prevTrait?.state)
        ) {
          await Promise.resolve(store.writeSoulTraitState(deps.tenant, { state: homeo.state, seedState, updatedAt: now }));
          traitState = homeo.state;
          traitStateForMood = traitState;
          stateWritten = true;
          homeoReport.written = true;
          deps.logger?.info?.(
            `[soul-trait] homeostasis elapsed=${homeo.elapsedDays.toFixed(1)}d factor=${homeo.factor.toFixed(4)} applied=true`,
          );
        }
        report.seedState = {
          written: stateWritten,
          from: seedTraits.length > 0 ? "form" : "prev",
        };
      } catch (err) {
        report.traitSkipped = `trait_failed: ${err instanceof Error ? err.message : String(err)}`;
        deps.logger?.warn?.(`[soul-worker] trait drift failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    // S3：事件史必须可重建——派生「自我失败/反悔/承诺」时读全量（含已归档行），
    // 否则一次判据收紧就会让历史从注入里凭空消失，「我当时说过什么」再也追不回来。
    // 归档行只供派生，不进本轮的窗口池（gates/mood 仍只看活跃窗口）。
    const historySource =
      typeof store.listSoulEpisodes === "function"
        ? ((await Promise.resolve(store.listSoulEpisodes(deps.tenant, { includeArchived: true, limit: 2000 }))) ?? episodePool)
        : minedEpisodes.episodes;
    // 自我失败/复盘/反悔、关系冲突/修复：从事件确定性长出，不经 LLM。
    // 已有同 itemId 的不覆盖（重跑幂等）。没有我的表态的事件不会进这里。
    // 先归属修复（B5）：同会话里「我后来补上了」被挖成 work 事件、进不了关系事实，
    // 直接 settle 只看得到三态。attachRepairs 把它认回原来那条冲突，再交给承诺核对。
    const facts = settlePromises(attachRepairs(historySource.flatMap(factsFromEpisode), historySource), historySource);
    // 承诺层：事件史里的「我答应过自己」不只进注入，还要落到 soul_promises 状态机——
    // 只派生事实不落库时，承诺表永远停在历史残行（生产：1 行 kept、无事件），
    // 承诺就没有「open → kept/broken」的可核对生命周期。
    // 幂等：按 (refKey, content) 对齐已有行；只有 open 行才迁移，终态不重放。
    let promiseStat: { created: number; kept: number; broken: number; skipped: number } | undefined;
    if (
      typeof store.upsertSoulPromise === "function" &&
      typeof store.transitionSoulPromise === "function" &&
      typeof store.listSoulPromises === "function"
    ) {
      const stat = { created: 0, kept: 0, broken: 0, skipped: 0 };
      try {
        const promiseFacts = facts.filter((f) => f.kind === "promise");
        if (promiseFacts.length > 0) {
          const existing = (await Promise.resolve(store.listSoulPromises(deps.tenant, { limit: 500 }))) ?? [];
          const byKey = new Map<string, { promiseId: string; status: string; refKey: string }>();
          for (const p of existing) byKey.set(`${p.refKey}\u0000${p.content}`, { promiseId: p.promiseId, status: p.status, refKey: p.refKey });
          for (const f of promiseFacts) {
            const refKey = f.object === "这件事" ? "" : f.object;
            const key = `${refKey}\u0000${f.text}`;
            let row = byKey.get(key);
            if (!row) {
              const created = await Promise.resolve(
                store.upsertSoulPromise(deps.tenant, {
                  content: f.text,
                  source: "episode-history",
                  createdAt: f.at,
                  refKey,
                }),
              );
              stat.created += 1;
              row = created?.promiseId ? { promiseId: created.promiseId, status: "open", refKey } : undefined;
              if (row) byKey.set(key, row);
            }
            const want = f.fulfillment === "kept" || f.fulfillment === "broken" ? f.fulfillment : undefined;
            if (!want || !row || row.status !== "open") {
              if (want) stat.skipped += 1;
              continue;
            }
            const moved = await Promise.resolve(
              store.transitionSoulPromise(deps.tenant, row.promiseId, want, {
                at: now,
                note: "episode-history settle",
                source: "evidence",
              }),
            );
            if (moved?.ok) {
              row.status = want;
              stat[want] += 1;
            } else {
              stat.skipped += 1;
            }
          }
        }
        promiseStat = stat;
      } catch (err) {
        // 承诺面失败不影响人格生长：记录并继续（下一 tick 会重试同一批事实）。
        deps.logger?.warn?.(
          `[soul-worker] promise sync failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
        );
        promiseStat = stat;
      }
    }
    if (promiseStat) report.promises = promiseStat;
    // P3 §4.5：目标层写者（soul_goals + 账本 + deps + working 锚）。放在承诺同步之后：
    // 本 tick 新落的承诺行在同一轮就能挂上 goal_id，「跨三天再问同一件事」时
    // 承诺行与目标行已经是一件事，而不是两张互不相认的表。
    // 只从显式承诺与计划长（goals.ts 的 PROMISE/PLAN 白名单），愿望句不立目标。
    // 失败只 warn 不阻断本轮人格/卡落库：目标层是派生视图，下一 tick 会重算；
    // 但必须留 warn，让「表里没有行」能区分「没跑」与「跑失败」。
    if (typeof store.upsertSoulGoal === "function") {
      try {
        report.goals = await runGoalMaintenance({
          store,
          tenant: deps.tenant,
          episodes: historySource,
          facts,
          now,
          ...(deps.logger ? { logger: deps.logger } : {}),
        });
      } catch (err) {
        deps.logger?.warn?.(
          `[soul-worker] goals 写入失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    // P4 §4.5/§4.6：自我模型与校准（soul_self_model + soul_calibration + 反思子表）。
    // 顺序在目标层之后：目标/承诺已经是结构化事实，自我模型才谈得上「哪类活我容易漏哪步」。
    // 只从可核对的事实长（工具失败、后续成功、重复失败、用户当场纠正），不从一句批评推性格；
    // 每条认识都带反例与 probation/retired 两个可被推翻的状态。失败只 warn 不阻断本轮。
    if (typeof store.upsertSoulSelfModel === "function" && typeof store.listSoulEvents === "function") {
      try {
        report.selfModel = await runSelfModelMaintenance({
          store,
          tenant: deps.tenant,
          now,
          ...(deps.logger ? { logger: deps.logger } : {}),
        });
      } catch (err) {
        deps.logger?.warn?.(
          `[soul-worker] self-model 写入失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    // P6 / t20：先给「老库里没有事件」的 episode 补事件，再让叙事去读。
    // 证据必须回指真实 soul_events 的规则一个字不动；这里补的是「当时没建事件」这件事本身。
    // 只补 L0 里已经存在的原话（唯一命中），不调模型、不生成内容；每 tick 有上限、重放幂等。
    // 失败只 warn 不阻断本轮：下 tick 会在同一条上重试。
    if (typeof store.provisionSoulEpisodeEvents === "function") {
      try {
        report.episodeProvision = await runEpisodeEventProvision({
          store,
          tenant: deps.tenant,
          now,
          ...(deps.logger ? { logger: deps.logger } : {}),
        });
      } catch (err) {
        deps.logger?.warn?.(
          `[soul-worker] episode 补事件失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    // P6 §4.8：叙事层（soul_narrative + 证据）。顺序在自我模型之后：章节的「转折/教训」
    // 读的是 episode 的 kind 变化与代价，不是情绪标签；同一时段只留一条 active（内容变才升版）。
    // 只巩固已结束的自然周——周期没走完就写会边写边改，幂等与「同期唯一」都没了。
    // 失败只 warn 不阻断本轮：自传是派生视图，下一 tick 会在同一窗口重算。
    if (typeof store.commitSoulNarrativeChapter === "function" && typeof store.listSoulNarrativeChapters === "function") {
      try {
        report.narrative = await runNarrativeMaintenance({
          store,
          tenant: deps.tenant,
          episodes: historySource,
          now,
          ...(deps.logger ? { logger: deps.logger } : {}),
        });
      } catch (err) {
        deps.logger?.warn?.(
          `[soul-worker] narrative 写入失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    // ADR-0039：巩固通道（回头重写一章 → 重述章 + 自我模型提案）。顺序在叙事之后、价值之前：
    // 它读的是「已成章的那一周 + 那一周的 episode」，要求章与证据都已落库；价值读的是重述后的
    // 自我史，晚一步才对得上。周期与幂等都在 runConsolidation 内部（先占键再写章），
    // 失败只 warn 不阻断本轮。
    if (deps.consolidate && typeof store.insertSoulConsolidateRun === "function") {
      try {
        report.consolidate = await runConsolidation({
          store,
          tenant: deps.tenant,
          tenantTag: tenantTagOf(deps.tenant),
          now,
          consolidate: deps.consolidate,
          ...(deps.logger ? { logger: deps.logger } : {}),
        });
      } catch (err) {
        deps.logger?.warn?.(
          `[soul-worker] consolidate 失败：${err instanceof Error ? err.message : String(err)}`,
        );
        report.consolidate = { outcome: "failed", code: "failed" };
      }
    }
    // P7 §4.9：价值层（soul_values + 写入侧 shadow gate + 两难）。放在最后：价值读的是
    // 「我选了什么、付出了什么」，这要求 episode、目标、自我模型、章节都已经是结构化事实。
    // 写入侧 gate 是 shadow：命中只落 soul_gate_log，**不拦写入**（现在拦它只会让记忆比现实干净）。
    // 失败只 warn 不阻断本轮：价值是派生视图，下一 tick 会在同一批证据上重算。
    if (typeof store.upsertSoulValue === "function") {
      try {
        report.values = await runValueMaintenance({
          store,
          tenant: deps.tenant,
          episodes: historySource,
          persona: [...map.values()],
          now,
          ...(deps.logger ? { logger: deps.logger } : {}),
        });
      } catch (err) {
        deps.logger?.warn?.(
          `[soul-worker] values 写入失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    // P2（2026-11-24）：她自己的生活（soul_agent_life）。放在价值层之后：这边读的是
    // 「她说的那句话里透出什么口味」，比价值层要求低（不要代价），但同样只能从已成型的事件里读。
    // 不接 agentLifeLlm 时整条通道缺席，report 保持 undefined——没跑与跑了 0 条必须能分开。
    if (deps.agentLifeLlm && typeof store.upsertSoulAgentLife === "function") {
      try {
        report.agentLife = await runAgentLifeMaintenance({
          store,
          tenant: deps.tenant,
          episodes: historySource,
          now,
          llm: deps.agentLifeLlm,
          // P6：同栏语义去重也要向量器。没有就不去重（不拿词面相似冒充语义同义）。
          ...(deps.embed ? { embed: deps.embed } : {}),
          ...(deps.logger ? { logger: deps.logger } : {}),
        });
      } catch (err) {
        deps.logger?.warn?.(
          `[soul-worker] agent-life 写入失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    const grown = historyToItems([...facts, ...reversals(facts)], now);
    let historyAdded = 0;
    const still = new Set(grown.map((item) => item.itemId));
    for (const item of grown) {
      const prev = map.get(item.itemId);
      if (prev && supersededIds.has(prev.itemId)) continue;
      // 同文同 id 已 active 时不必重建；但权重与 direction 都是判据的一部分：
      // 权重决定注入顺序；direction 是信任升降的语义，旧行缺 direction 时不能因为
      // 「文本没变、权重没变」就永远不补——那会让生产关系史一直停在无方向的旧快照上。
      // 降级/冻结的事实只有拿到**新的证据日**才允许复活：同一批老事件每 tick 重挖一遍，
      // 若每 tick 都把降级条目重建成 active，就会「降级→重建」无限空转（90 天回放：
      // relationship 15 条每 tick 各降级一次、degrade 174 次而 last_evidence_at 停在 8 月）。
      if (prev && prev.state !== "active" && !isNewEvidenceDay(prev, item)) continue;
      if (!historyItemNeedsUpdate(prev, item)) continue;
      // 同对象上限**不在这里判**（a3r2 攻击）：这里判的时候 3c 续命还没跑、consolidate 也还没跑，
      // 续命会把 lastEvidenceAt 往前推、把 degraded 提回 active，pool 的排序随之改变——
      // 先放行再改序，等于拿旧序给新序背书，条目照样会掉到 cap 外面。判定统一挪到 3d。
      map.set(item.itemId, prev ? { ...item, createdAt: prev.createdAt } : item);
      touchedByHistory.add(item.itemId);
      historyAdded += 1;
      const admitEntry = ledgerOf(prev, item, now, deps.trigger, prev ? "update" : "admit", "事件史确定性长出，非模型自评", ["episode_history"]);
      ledger.push(admitEntry);
      // 3d 撤回时要把这一行一起撤掉：撤回的意思是「这条从没成为活事实」，
      // 留着 admit 行等于账本单方面宣布它存在过。
      touchEntries.set(item.itemId, admitEntry);
      personaDisposition.set(item.itemId, "history");
    }
    let historyRetired = 0;
    for (const [id, item] of [...map]) {
      const source = (item.meta as { source?: string } | undefined)?.source;
      if (source !== "episode-history" || item.state !== "active" || still.has(id)) continue;
      const frozen: PersonaItem = freezeItem(item, now);
      map.set(id, frozen);
      historyRetired += 1;
      ledger.push(ledgerOf(item, frozen, now, deps.trigger, "freeze", "事件史规则收紧后不再构成事实，退出注入", ["episode_history"]));
    }
    if (historyAdded > 0) report.historyAdded = historyAdded;
    if (historyRetired > 0) report.historyRetired = historyRetired;
  } catch (err) {
    deps.logger?.warn?.(`[soul-worker] episode mining failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`);
  }

  // 1d) 情绪进入判断（2026-11-05 结构返工）：生成候选之前先算「此刻」。
  // 旧实现把心境积分放在生成之后，只写库/渲染一行——情绪对判断零影响。
  // 这里把「相对基线偏离 + 最近一次真实对象」转成一条**本次情境的默认倾向**，同时进
  // prompt 与账本 action=arbitrate：同一批候选在偏沉/偏积极两种心境下拿到的上下文不同，
  // 且事后可回放「当时为什么先防着/先信一次」。
  let promptMoodLine: string | undefined;
  let promptMoodBias: string | undefined;
  // 自我向情绪 + 同一对象反复未修 → 本轮生长排期（不是永久封禁，修复写下即放行）。
  // 门是否可达的可观测性（只报告，不参与判断）。
  let moodGateObs: SoulMoodReport["gate"];
  if (typeof store.readSoulState === "function" && typeof store.recentAffectSignals === "function") {
    try {
      const prevState = (await Promise.resolve(store.readSoulState(deps.tenant))) as
        | {
            valence?: number;
            arousal?: number;
            baselineValence?: number | null;
            baselineArousal?: number | null;
            dominance?: number | null;
            baselineDominance?: number | null;
            sampleCount?: number | null;
            updatedAt?: string;
            emotionObject?: string | null;
            emotionLabel?: string | null;
            emotionIntensity?: number | null;
            emotionAt?: string | null;
          }
        | null;
      if (prevState && typeof prevState.valence === "number" && typeof prevState.arousal === "number") {
        const prevMood: MoodState = {
          valence: prevState.valence,
          arousal: prevState.arousal,
          baselineValence: typeof prevState.baselineValence === "number" ? prevState.baselineValence : 0,
          baselineArousal: typeof prevState.baselineArousal === "number" ? prevState.baselineArousal : 0.3,
          // 支配感：旧行没有这列就不带（整合按 0.5 缺省），不把缺列读成「很被动」。
          ...(typeof prevState.dominance === "number" ? { dominance: prevState.dominance } : {}),
          ...(typeof prevState.baselineDominance === "number" ? { baselineDominance: prevState.baselineDominance } : {}),
          updatedAt: prevState.updatedAt ?? now,
          sampleCount: prevState.sampleCount ?? 0,
        };
        // ADR-0032 E6：判断轨不再自算一遍情绪（旧实现把 L1 信号与事件各判一次，与自评读数
        // 叠在一起就是同一件事记两遍功）。心境用 persisted 值按时间推进到 now，
        // 「此刻是哪条情绪」直接取最近一条 after 读数——同一份事实只有一个来源。
        const latestReadingRow =
          typeof store.listSoulEmotions === "function"
            ? ((await Promise.resolve(store.listSoulEmotions(deps.tenant, { phase: "after", limit: 1 }))) as SoulEmotionRecord[])[0]
            : undefined;
        const events = latestReadingRow ? [emotionEventFromReading(latestReadingRow, cfg)] : [];
        const mood = integrateMood(prevMood, [], now, cfg);
        const ranked = activeEmotions(events, now);
        const moodSign = Math.sign(mood.valence);
        // 到期判据：窗口里只要还有一条说得出口的对象就拿它当原因，注入面会永远写
        // 「因为 X 正在消退」——原因永不到期。所以 top 必须是「还活着」的那条。
        const live = (e: (typeof ranked)[number]): boolean => isReusableAffectObject(e.object);
        const top =
          ranked.find((e) => live(e) && Math.sign(e.valence) === moodSign) ??
          ranked.find(live);
        // 当前情绪对象：优先本轮活着的情绪，其次落库的 emotion_object（事件几小时后必然
        // 退出 activeEmotions，但对象史还在——复发计数与判断倾向仍需要它）。
        const object = (top?.object ?? "").trim() || (prevState?.emotionObject ?? "").trim();
        // 同一对象的历史：次数/峰值/修复，口径与注入侧 objectRecurrence 同源。
        // 对象要与 episode 侧同一口径（含 userStance 优先的派生），否则「同一个对象」
        // 只在心境行里成立、在复发计数里永远是 0；hits 的 object 也必须同源，
        // 否则 objectRecurrence 会把每条都当空对象滤掉、计数恒 0。
        const hits = object === ""
          ? []
          : episodePool
              .filter((ep) => emotionObjectForEpisode(ep) === object)
              .map((ep) => ({
                episodeId: ep.episodeId,
                at: ep.at,
                object: emotionObjectForEpisode(ep) || (ep.object ?? ""),
                intensity: Math.abs(ep.valence ?? 0),
                valence: ep.valence ?? 0,
                // 与读侧立场共用 episodeRepaired：只认「补上了/已按/已改/改完/改口」，不认「收口」。
                repaired: episodeRepaired(ep),
              }));
        // 修复看「最近一次」而不是「历史上曾经」：早先补过一次、后来又漏，
        // 旧的 some(repaired) 会把这次新欠账永久放行——门就再也不会响。
        const latestHit = hits.length > 0
          ? [...hits].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]
          : undefined;
        const repaired = latestHit?.repaired === true;
        // 情绪门只对「此刻真有一条在场情绪」生效：没有活着的情绪就没有判断偏移，
        // 不能拿上一条已经退场的历史标签继续压身份生长。
        // 「在场」要跨轮算：本轮没有新事件时（6h 节流下很常见），上一轮写下的情绪
        // 只要还没过到期判据就仍然在场——否则状态明明还在，门却按空穿过。
        // ADR-0032 E6：没有 TTL / 衰减判据。上一条读数只要还在库里，它就是「上一次读到的事实」，
        // 由模型带着时刻自己判断还成不成立；代码不再猜「现在过期了没有」。
        const prevLive = !!prevState?.emotionObject && !!prevState.emotionLabel;
        const gateFocus = moodFocusOf(top?.label ?? (prevLive ? prevState?.emotionLabel ?? "" : ""));
        const gate =
          gateFocus !== "none" && object !== ""
            ? moodGrowthGate({
                focus: gateFocus,
                object,
                count: hits.length,
                repaired,
              })
            : undefined;
        // 门是否可达：对象锚抽不出来的条数、被挡在 count>=2 之外的次数都写进 report，
        // 不为了「让门命中」去降阈值。
        {
          const episodeObjects = episodePool.map((ep) => emotionObjectForEpisode(ep));
          moodGateObs = {
            focus: gateFocus,
            object,
            hits: hits.length,
            opened: gate !== undefined,
            ...(gate
              ? {}
              : {
                  declined:
                    gateFocus === "none"
                      ? ("no_live_emotion" as const)
                      : object === ""
                        ? ("object_missing" as const)
                        : hits.length < 2
                          ? ("count_below_2" as const)
                          : ("not_deferred" as const),
                }),
            episodes: {
              total: episodeObjects.length,
              objectMissing: episodeObjects.filter((o) => o === "").length,
            },
          };
        }
        if (gate) {
          // S5：门只观测不否决——记录「这一轮本来会被挡住什么」，但不再拦候选。
          // 情绪对判断的影响改由 moodBias / 注意力重排承担（有证据的候选不该被情绪封口）。
          deps.logger?.info?.(`[soul-worker] mood gate observed (no veto): ${gate.code} → 本可暂缓 ${gate.defer.join("/")}｜${gate.reason}`);
          ledger.push({
            entryId: `mg-${now.slice(0, 10)}-${textHash(gate.code + "|" + object + "|" + (top?.label ?? ""))}`,
            at: now,
            trigger: deps.trigger,
            layer: "all",
            action: "arbitrate",
            gates: ["mood_gate", "observed_only", gate.code],
            reason: `${gate.code}｜object=${object} count=${hits.length} repaired=${repaired} latest=${latestHit?.at ?? "none"} label=${top?.label ?? "prev"}｜no veto (S5)｜${gate.reason}`,
            evidenceIds: hits.map((h) => h.episodeId).slice(0, 8),
          });
        }
        const reading = readMood(mood, { emotion: top, threshold: cfg.moodDeviationThreshold * 0.5 });
        promptMoodLine = renderMoodLine(mood, { emotion: top, threshold: cfg.moodDeviationThreshold * 0.5 });
        const topEpisode = object !== "" ? episodePool.find((ep) => ep.object === object) : undefined;
        // 事件来自 L1 摘要时 object 是从首句抽的短语，未必与 episode 池里的 object 逐字相同；
        // 判断倾向只需要「对什么」，没有可回指的 episode 就不编造出处（evidenceIds 留空）。
        const biasEpisode =
          topEpisode ??
          (object !== "" ? ({ episodeId: "", object } as unknown as SoulEpisode) : undefined);
        promptMoodBias =
          moodBiasLine(mood, {
            episode: biasEpisode,
            threshold: cfg.moodDeviationThreshold,
            ...(hits.length > 0 ? { hits } : {}),
          }) ?? undefined;
        if (promptMoodBias) {
          ledger.push({
            entryId: `arb-${now.slice(0, 10)}-${textHash(promptMoodBias)}`,
            at: now,
            trigger: deps.trigger,
            layer: "all",
            action: "arbitrate",
            gates: ["mood_bias"],
            reason: promptMoodBias,
            evidenceIds: topEpisode ? [topEpisode.episodeId] : [],
          });
        }
        deps.logger?.info?.(
          `[soul-worker] mood cue: ${reading.phrase}${promptMoodBias ? `；bias=${promptMoodBias}` : "；无对象/未偏离，不产生判断偏移"}`,
        );
      }
    } catch (err) {
      deps.logger?.warn?.(`[soul-worker] mood cue failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 2) 语料生长（确定性）+ 3) LLM 候选（可选，同门）
  let records: SoulEvidenceRecord[] = [];
  if (deps.recentRecords) {
    try {
      records = (await deps.recentRecords()) ?? [];
    } catch (err) {
      deps.logger?.warn?.(`[soul-worker] recentRecords failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const mined = mineCandidates(records, cfg);
  // 单条 L1 记录就能抽出的候选，天然过不了 minEvidence：不送门、不落拒绝账本，
  // 否则每轮几百条结构性 insufficient_evidence 会把真实 LLM 拒绝原因淹掉。
  // 结构上不可能过门的确定性候选不进闸门：identity/values/self/narrative 的闸门要求挂真实
  // ep-* 事件证据，voice 要求 ≥2 条逐字原话；L1 逐句挖出来的候选两样都没有。以前它们每 tick
  // 都送进闸门被拒一遍（生产 stance_missing/dilemma_missing/episode_missing 三位数/日几乎全
  // 是它），把真实模型候选的拒绝原因淹掉。改为按结构预过滤，并单独落 soul_gate_stats
  // （prefilter_* 计数），数字仍可见，只是不再冒充「模型提案被拒」。
  const STRUCTURAL_LAYERS = new Set<SoulLayer>(["identity", "values", "self", "narrative", "voice", "human"]);
  const prefiltered: Array<{ layer: string; code: string; count: number }> = [];
  const bumpPrefilter = (layer: string, code: string) => {
    const row = prefiltered.find((r) => r.layer === layer && r.code === code);
    if (row) row.count += 1;
    else prefiltered.push({ layer, code, count: 1 });
  };
  const candidates: SoulMergeCandidate[] = [];
  // Round23（R23-1）：identity 事实的出处是 L1 record_id（m_* 等），而闸门的 episode 门只认 ep-*
  // （gates.ts countEpisodeEvidence）。先把本轮 episodePool 反查成 record_id → ep-* 映射：
  // 能解析的补进候选（事件出处成立），解析不到的在闸门外挡下并计数。
  const epByRecordId = episodeIdsByRecordId(episodePool);
  // R26-1：第二跳映射（L1 record_id → L0 消息 id）必须对**两条候选来源**都可用。
  // 模型侧 prompt 的 records 行给的是 m_* 记录 id，事件池的键却是 msg-*（生产 317 条事件里
  // 305 条 msg-*、12 条 ft-*，没有一条是 L1 id）；旧代码只在 identity 事实分支里建这张映射，
  // 模型候选直接 `ids.filter(id => episodeIds.has(id))`——引用 m_* 的候选事件证据当场归零，
  // 于是必然 episode_missing。这里把映射提到外面按需分两批补齐。
  const msgByL1 = new Map<string, string[]>();
  const readWithArchive = (store as {
    getL1ByIdsWithArchive?: (ids: string[]) =>
      | Promise<Array<{ record_id?: string; source_message_ids?: string[] }>>
      | Array<{ record_id?: string; source_message_ids?: string[] }>;
  }).getL1ByIdsWithArchive;
  const primeMsgByL1 = async (ids: string[]): Promise<void> => {
    const need = [...new Set(ids.filter((id) => id !== "" && !epByRecordId.has(id) && !msgByL1.has(id)))];
    if (need.length === 0 || typeof readWithArchive !== "function") return;
    try {
      const rows = (await Promise.resolve(readWithArchive.call(store, need))) ?? [];
      for (const row of rows) {
        const rid = typeof row?.record_id === "string" ? row.record_id : "";
        const msgs = Array.isArray(row?.source_message_ids)
          ? row.source_message_ids.filter((m): m is string => typeof m === "string" && m !== "")
          : [];
        if (rid !== "" && msgs.length > 0) msgByL1.set(rid, msgs);
      }
    } catch (err) {
      // 溯源是增益不是前提：查不到就退回「没有事件出处」，不影响本轮其它写入。
      deps.logger?.warn?.(`[soul-worker] evidence provenance lookup failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  for (const c of mined) {
    if (new Set(c.evidenceIds).size < cfg.minEvidence) continue;
    if (STRUCTURAL_LAYERS.has(c.layer)) {
      const eps = (c as { episodeIds?: string[] }).episodeIds?.length ?? 0;
      if (eps === 0) {
        bumpPrefilter(c.layer, c.layer === "voice" ? "prefilter_no_quotes" : "prefilter_no_episode");
        continue;
      }
    }
    candidates.push({ ...c, origins: ["l1"] });
  }
  // S6 单产线：identity 事实与语料/LLM 候选同数组——不在这里单独落库。
  // 两处来源都只是「候选」，准入门与事务在 7) 统一收口。
  if (deps.identityFacts) {
    try {
      const facts = (await deps.identityFacts()) ?? [];
      let accepted = 0;
      let prefilteredIdentity = 0;
      // 第二跳的输入：本批出处里第一跳解析不到的 L1 id。只查这一批，不扫全窗。
      const unresolvedIds = [
        ...new Set(
          facts.flatMap((f) =>
            Array.isArray(f?.evidenceIds)
              ? f.evidenceIds.filter((x): x is string => typeof x === "string" && x !== "" && !epByRecordId.has(x))
              : [],
          ),
        ),
      ];
      await primeMsgByL1(unresolvedIds);
      for (const f of facts) {
        const text = typeof f?.text === "string" ? f.text.trim() : "";
        const ids = Array.isArray(f?.evidenceIds) ? f.evidenceIds.filter((x): x is string => typeof x === "string" && x !== "") : [];
        if (!text || ids.length === 0) continue;
        // R31-1：双槽 prompt 的 slot identity 是**用户身份**（他是谁/他的职责），不是 agent 自我。
        // 此前这条信息在 producer 里被丢掉、worker 一律当 identity 候选送审，于是描述句必然连挂
        // dilemma_missing + stance_missing（生产 2026-11-19 三码 763/761/522 近乎相等）。
        // 用户身份事实不属于人格层，挡在闸门外并单独计数，不冒充「模型提案被拒」。
        if (f.subject === "user") {
          bumpPrefilter("identity", "prefilter_user_identity");
          prefilteredIdentity += 1;
          continue;
        }
        // self_identity 是旧槽名，人格层里没有这一层：统一落到 identity（D2）。
        // Round23（R23-1）：把 L1 出处解析成 ep-* 一起挂上。此前直接把 m_* 当 evidenceIds 送进闸门，
        // 而 episode 门只数 ep-*，于是每条身份事实必然连挂 episode_missing + dilemma_missing + stance_missing
        // （生产三码计数近乎相等就是这么来的）。
        const epIds = resolveEpisodeIds(ids, epByRecordId, msgByL1);
        if (epIds.length === 0) {
          // 采到的行不是任何事件的出处：结构上过不了 identity 的 ≥N 事件门。
          // 挡在闸门外并按 prefilter_* 计数，不让它冒充「模型提案被拒」。
          bumpPrefilter("identity", "prefilter_no_episode");
          prefilteredIdentity += 1;
          continue;
        }
        candidates.push({
          layer: "identity",
          text,
          evidenceIds: [...new Set([...ids, ...epIds])],
          episodeIds: epIds,
          origins: ["l1", "model", "episode"],
        });
        accepted += 1;
      }
      report.identity = {
        proposed: facts.length,
        candidates: accepted,
        ...(prefilteredIdentity > 0 ? { prefiltered: prefilteredIdentity } : {}),
      };
    } catch (err) {
      deps.logger?.warn?.(`[soul-worker] identityFacts failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`);
      report.identity = { proposed: 0, candidates: 0, skipped: err instanceof Error ? err.message : String(err) };
    }
  } else {
    report.identity = { proposed: 0, candidates: 0, skipped: "no_identity_source" };
  }
  // 快照放在 identity 事实之后：它们的结构预过滤也要出现在 report.prefiltered 里。
  if (prefiltered.length > 0) report.prefiltered = prefiltered;
  const llmBudget = openCostBudget(deps.llmCallBudget ?? 1);
  // 告警的读者在下一轮，不在本轮：本轮刚算出 language_unmapped 时改写已经跑完。
  // 上一轮账本有这条，就跳过 LLM 改写。事件、情绪、承诺核对照跑，不把整个人格冻住。
  // 时间窗：一条旧告警不能永久停掉改写。窗口取一个整合周期（缺省 6h）；语言没修好时
  // 每轮 tick 都会重新记一条告警，所以窗口会一直被刷新；修好后最多再挡一个周期就自动解除。
  const languageHoldMs = Math.max(1, cfg.updateIntervalHours) * 60 * 60 * 1000;
  const languageHeld = recentLedger.some(
    (e) => (e.gates ?? []).includes("language_unmapped") && Date.parse(e.at) >= Date.parse(now) - languageHoldMs,
  );
  if (languageHeld && deps.rewriter) {
    report.skipped = [report.skipped, "language_unmapped"].filter(Boolean).join(";");
  }
  if (deps.rewriter && records.length > 0 && !cadenceSkipped && !languageHeld && !chargeCall(llmBudget)) {
    report.skipped = [report.skipped, "llm_budget"].filter(Boolean).join(";");
  } else if (deps.rewriter && records.length > 0 && !cadenceSkipped && !languageHeld) {
    try {
      const proposed = await deps.rewriter({
        // state 要一起给模型：degraded/frozen 的旧条目只有「被原样重提 + 新证据」才能复活，
        // 模型看不到状态就永远不知道该救谁（旧 prompt 只给 layer+text）。
        existing: [...map.values()].map((i) => ({ layer: i.layer, text: redactSecrets(i.text), state: i.state })),
        // 「id | 内容」：prompt 要求 evidenceIds 必须来自输入记录，不把 id 给出去等于让它编。
        // 进模型前脱敏：密钥不能进 prompt，也不能进拒绝账本的原文。
        records: records.slice(0, 200).map((r) => redactSecrets(`${r.id} | ${r.content}`)),
        // 事件是身份主张的唯一合法证据；原话是 voice 的唯一合法素材。
        episodes: episodeDigest(episodePool, { max: cfg.maxEpisodesForPrompt }),
        voiceQuotes: [...voiceRecords.entries()].slice(0, 120).map(([id, text]) => redactSecrets(`「${text}」 | ${id}`)),
        moodLine: promptMoodLine,
        moodBias: promptMoodBias,
        personName: cfg.personName,
        maxCandidates: Math.max(1, cfg.maxUpdatedPerCycle),
        minEvidence: cfg.minEvidence,
      });
      deps.logger?.info?.(
        `[soul-worker] rewriter proposed ${(proposed ?? []).length} candidate(s)` +
          ((proposed ?? []).length > 0
            ? `；首条 = ${String((proposed ?? [])[0]?.layer)}: ${String((proposed ?? [])[0]?.text).slice(0, 40)}`
            : ""),
      );
      for (const p of proposed ?? []) {
        if (typeof p?.text !== "string" || typeof p?.layer !== "string") continue;
        if (!INJECTED.includes(p.layer as SoulLayer)) continue;
        const ids = Array.isArray(p.evidenceIds) && p.evidenceIds.length > 0
          ? p.evidenceIds.filter((x): x is string => typeof x === "string")
          : records.slice(0, 3).map((r) => r.id);
        // 事件 id 与 few-shot 一律过滤到本轮真实池内：模型编 id 就当场失去证据，
        // 而不是靠「prompt 里求它别编」。
        // R26-1：直连 ep-* 之外，再把 m_* / msg-* 出处走两跳解析成事件；只认本轮池内的 id。
        // 映射按这一条候选引用的 id 现补（不能只用 records 的 id：模型可以引用更早的记录）。
        await primeMsgByL1(ids);
        const resolvedEpIds = resolveEpisodeIds(ids, epByRecordId, msgByL1).filter((id) => episodeIds.has(id));
        const epIds = [...new Set([...ids.filter((id) => episodeIds.has(id)), ...resolvedEpIds])];
        // 条目出处要能一路回查到 L0 原文：ep-* 是真事件，但 soul_persona.evidence 里
        // 只有 ep-* 时，审计者还得再跳一层。把被引事件的 quote.recordId（msg-*）一并写入，
        // ep → soul_episodes.quote.recordId 的链仍在 meta.episodeIds/quote 里保留。
        const epRecordIds = epIds
          .map((id) => episodePool.find((e) => e.episodeId === id)?.quote?.recordId)
          .filter((x): x is string => typeof x === "string" && x !== "");
        // voice 的 fewShot 必须「quote 与 recordId 逐字对应」：只校验 recordId 存在，
        // 模型可以拿 A 的原话配 B 的 id，审计链就是假的。对应不上就整条丢掉。
        const fewShots = (p.fewShot ?? []).filter(
          (q) => q && typeof q.quote === "string" && voiceRecords.get(q.recordId) === q.quote,
        );
        const fewShotIds = fewShots.map((q) => q.recordId);
        const evidencedIds = [...new Set([...ids, ...epRecordIds, ...fewShotIds])];
        // 来源如实标注：模型提出的「表述」，但证据是真实 L1 记录 / 事件 → 两类都记，
        // 独立性门按 50% 自身产出算（纯 model 来源会被 self_evidence 拒，这才是它该有的下场）。
        candidates.push({
          layer: p.layer as SoulLayer,
          text: p.text,
          // 事件 id + 真实原话 recordId 同时写进 evidenceIds：条目出处必须能回查
          //（ep-* → soul_episodes → quote.recordId 原文），而不是只剩一个空数组。
          // 出处门另按 episodeIds 计数。
          evidenceIds: evidencedIds,
          origins: ["l1", "model", ...(epIds.length > 0 ? (["episode"] as const) : [])],
          episodeIds: epIds,
          fewShots,
        });
      }
    } catch (err) {
      deps.logger?.warn?.(`[soul-worker] rewriter failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  // 变更率窗口：windowDays 内同层最多 windowRewrites 次改写（从账本取真实历史，不靠内存计数）。
  const windowStart = Date.parse(now) - cfg.windowDays * 86_400_000;
  const updatesInWindow: Partial<Record<SoulLayer, number>> = {};
  for (const e of recentLedger) {
    if (e.action !== "update" || typeof e.layer !== "string") continue;
    // 同文刷新/复活也记 update（gates=evidence），但不是改写，不占 churn 窗口。
    if (!Array.isArray(e.gates) || !e.gates.includes("alpha_update")) continue;
    const at = Date.parse(e.at);
    if (!Number.isFinite(at) || at < windowStart) continue;
    const layer = e.layer as SoulLayer;
    updatesInWindow[layer] = (updatesInWindow[layer] ?? 0) + 1;
  }
  // 逐字语料必须包含本轮全部事件的原话：关系候选引的是「他当时说的那句」，
  // 可能早于最近 400 条 L0；只拿 records 会把真实原话判成 verbatim_missing。
  const verbatimCorpus = [
    ...records.map((r) => r.content),
    ...episodePool.map((ep) => ep.quote?.text ?? "").filter((t) => t !== ""),
  ];
  const grown = mergeCandidates([...map.values()], candidates, now, cfg, verbatimCorpus, {
    updatesInWindow,
    superseded: supersededIds,
    episodeIds,
    voiceRecords,
    episodesById: new Map(episodePool.map((ep) => [ep.episodeId, ep])),
    personNamesByKey,
    trigger: deps.trigger,
  });
  for (const it of grown.items) map.set(it.itemId, it);
  // a3r3：候选过门这条 admit 路径（mergeCandidates）此前完全不进 touchedByHistory，
  // 3d 判不到它，它就能在同一 tick 里被 consolidate 按 cap 取代——账本上留下一条
  // 「刚 admit 就被 invalidate」且 valid_from == valid_to 的行。新 id 一律纳入 3d。
  for (const entry of grown.ledger) {
    if (entry.action !== "admit" || typeof entry.itemId !== "string") continue;
    if (!grown.admitted.some((a) => a.itemId === entry.itemId)) continue;
    touchedByHistory.add(entry.itemId);
    personaDisposition.set(entry.itemId, "merge");
    touchEntries.set(entry.itemId, entry);
  }
  report.admitted += grown.admitted.length;
  report.updated += grown.updated;
  report.rejections.push(...grown.rejections);
  ledger.push(...grown.ledger);
  // P0-2：门拒计数落 soul_gate_stats。统计是观测面，写失败只 warn，绝不能改准入结果。
  if (grown.gateStats.length > 0 && typeof store.bumpSoulGateStats === "function") {
    try {
      await Promise.resolve(store.bumpSoulGateStats(deps.tenant, grown.gateStats));
    } catch (err) {
      deps.logger?.warn?.(`[soul-worker] gate stats failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  // 预过滤同样要可观测：它替代的是「被闸门拒」，不是「消失」。
  if (prefiltered.length > 0 && typeof store.bumpSoulGateStats === "function") {
    try {
      await Promise.resolve(
        store.bumpSoulGateStats(
          deps.tenant,
          prefiltered.map((r) => ({ day: now.slice(0, 10), code: r.code, layer: r.layer, count: r.count, at: now })),
        ),
      );
    } catch (err) {
      deps.logger?.warn?.(`[soul-worker] prefilter stats failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 2b) 语言覆盖告警：判据目前只覆盖中英；日文假名/韩文谚文出现时必须告警，
  // 不能因为日文里夹着汉字就被当成中文放过。没有汉字且零生长也告警（英文路径失效的现场）。
  // 不能静默：这正是「换个语言就不长人格」的现场，必须有一个可告警的指标，而不是等人发现人格是空的。
  const joinedText = records.map((r) => String(r.content)).join("\n");
  // 只需要「有没有汉字」这个布尔值：用 test 短路，不数 35 万个匹配（生产 4707 条语料下
  // 数 CJK 一次要 ~70ms，而告警只看 0/非0）。假名/谚文仍精确计数，它们通常为 0，代价小。
  const hasCjk = /[\u3400-\u9fff\uf900-\ufaff]/u.test(joinedText);
  const countOf = (re: RegExp) => joinedText.match(re)?.length ?? 0;
  const kanaChars = countOf(/[\u3040-\u30ff]/gu);
  const hangulChars = countOf(/[\uac00-\ud7af]/gu);
  const unmappedChars = kanaChars + hangulChars;
  const noGrowth = grown.admitted.length === 0 && grown.updated === 0;
  if (records.length >= 20 && (unmappedChars > 0 || (!hasCjk && noGrowth))) {
    const scripts = [kanaChars > 0 ? `假名 ${kanaChars}` : "", hangulChars > 0 ? `谚文 ${hangulChars}` : ""].filter(Boolean).join("/");
    const detail = unmappedChars > 0
      ? `语料 ${records.length} 条、未覆盖文字 ${scripts} 个（mined=${mined.length}, 过门候选=${candidates.length}, admit=${grown.admitted.length}/update=${grown.updated}）：判据语言未覆盖这场语料`
      : `语料 ${records.length} 条、汉字 0 个，本轮 admit=0/update=0（mined=${mined.length}, 过门候选=${candidates.length}）：判据语言未覆盖这场语料`;
    report.alerts = [...(report.alerts ?? []), { code: "language_unmapped", class: "control", detail, records: records.length, admitted: grown.admitted.length, updated: grown.updated }];
    deps.logger?.warn?.(`[soul-alert] language_unmapped | ${detail}`);
    // 6h 内已写过同 code 的 alert 账本 → 只更新 report.alerts，不再追加行（跨窗口仍续报）。
    if (!(await alertRecentlyLogged("language_unmapped"))) {
      ledger.push({
        entryId: `led-alert-lang-${now}-${records.length}`,
        at: now,
        trigger: deps.trigger,
        layer: "all",
        action: "alert",
        gates: ["language_unmapped"],
        reason: detail,
        evidenceIds: [],
      });
    }
  }

  // 3b) 矛盾：同对象更晚的一次未修复失败，证伪了此前「我补上了」的主张。
  // 这是 contradictions 计数唯一的生产者——没有它，freezeContradictions 永远不可能生效，
  // 一条被反复推翻的修复主张会一直停在注入里。
  for (const hit of contradictRepairClaims([...map.values()], episodePool)) {
    const prev = map.get(hit.itemId);
    if (!prev) continue;
    const next = planContradiction(prev, now, cfg, `后来「${hit.object}」又没修好（${hit.episodeId}）`);
    map.set(hit.itemId, { ...next, meta: { ...(next.meta ?? {}), lastContradictionEpisode: hit.episodeId } });
    ledger.push(
      ledgerOf(
        prev,
        next,
        now,
        deps.trigger,
        "contradict",
        `object=${hit.object} episode=${hit.episodeId} at=${hit.at}`,
        ["contradiction", ...(next.state === "frozen" ? ["frozen_by_contradiction"] : [])],
      ),
    );
    if (next.state === "frozen") {
      deps.logger?.warn?.(`[soul] contradiction froze ${next.itemId} after ${next.contradictions ?? 0} (${hit.object})`);
    }
  }

  // 3c) 事件史续命（确定性）：本轮新事件若对该层有信息量，就把这条人格的证据时钟推进。
  // 为什么不能只靠 rewriter：候选名额 maxUpdatedPerCycle（缺省 3）永远小于八层，90 天回放实拍
  // identity/values/self 反复被生命周期降级——不是「没有新证据」，而是模型没抢到名额重提同一句。
  // 这里用事件自带的 layers（episode.ts:247 EPISODE_KIND_LAYERS）做确定性对账，续命不占 LLM 名额。
  // 边界：不碰 human（单写者=人物档案提炼器，gates.human_writer_removed）；不救 frozen（矛盾裁决必须等新候选过门）。
  {
    const freshByLayer = new Map<SoulLayer, SoulEpisode[]>();
    for (const ep of tickFreshEpisodes) {
      for (const layer of ep.layers ?? []) {
        if (layer === "human") continue;
        const list = freshByLayer.get(layer) ?? [];
        list.push(ep);
        freshByLayer.set(layer, list);
      }
    }
    for (const prev of [...map.values()]) {
      if (supersededIds.has(prev.itemId)) continue;
      const eps = freshByLayer.get(prev.layer);
      if (!eps || eps.length === 0 || prev.state === "frozen") continue;
      const unseen = eps.filter((ep) => !prev.evidenceIds.includes(ep.episodeId));
      if (unseen.length === 0) continue;
      const revived = prev.state === "degraded" ? planRevive(prev, now, unseen.map((ep) => ep.episodeId)) : prev;
      // lastEvidenceAt 是「证据本身的时间」，不是这一 tick 的时刻：回填的旧事件不能让老化钟归零，
      // 也不能把已有更新的证据时间倒退（A1 Round19；老化只看这一列，见 persona.ts:265）。
      const next: PersonaItem = {
        ...revived,
        lastEvidenceAt: advanceEvidenceClock(prev.lastEvidenceAt, unseen.map((ep) => ep.at)),
        updatedAt: now,
        evidenceIds: Array.from(new Set([...prev.evidenceIds, ...unseen.map((ep) => ep.episodeId)])),
        evidenceDays: Array.from(new Set([...prev.evidenceDays, ...unseen.map((ep) => ep.at.slice(0, 10))])),
      };
      if (prev.state === "degraded") delete (next as { validTo?: string }).validTo;
      map.set(next.itemId, next);
      const reviveEntry = ledgerOf(
          prev,
          next,
          now,
          deps.trigger,
          "update",
          prev.state === "degraded"
            ? `事件史续命（degraded → active，${unseen.length} 条新事件覆盖该层）`
            : `事件史续命（${unseen.length} 条新事件覆盖该层）`,
          ["evidence", "episode_refresh", ...(prev.state === "degraded" ? ["revive"] : [])],
      );
      ledger.push(reviveEntry);
      // 续命也算「本轮写过这一条」：它把 lastEvidenceAt 往前推、把 degraded 提回 active，
      // 池里的排序因此变了——3d 必须重新判一次它是不是掉到 cap 外面（a3r2 攻击）。
      touchedByHistory.add(next.itemId);
      touchEntries.set(next.itemId, reviveEntry);
      personaDisposition.set(next.itemId, "revive");
    }
  }

  // 4) 生命周期 + 5) 合并
  const life = planLifecycle([...map.values()], now, cfg);
  for (const it of life.items) {
    const prev = map.get(it.itemId);
    if (prev && prev.state !== it.state) {
      ledger.push(
        ledgerOf(
          prev,
          it,
          now,
          deps.trigger,
          it.state === "frozen" ? "freeze" : it.state === "degraded" ? "degrade" : "revive",
          `${prev.state} → ${it.state}（无新证据 ${cfg.degradeAfterDays}/${cfg.freezeAfterDays} 天）`,
          ["lifecycle"],
        ),
      );
    }
    map.set(it.itemId, it);
  }
  report.degraded = life.degraded.length;
  report.frozen = life.frozen.length;
  report.revived = life.items.filter((it) => {
    const prev = existing.find((e) => e.itemId === it.itemId);
    return prev ? (prev.state === "frozen" || prev.state === "degraded") && it.state === "active" : false;
  }).length;

  const mergePlan = planMerge([...map.values()], cfg.mergeSimilarity, now, textSimilarity);
  for (const m of mergePlan.merged) {
    const prev = map.get(m.item.itemId);
    map.set(m.item.itemId, m.item);
    ledger.push(
      ledgerOf(prev, m.item, now, deps.trigger, "merge", `并入 ${m.into}（相似 ${m.similarity.toFixed(3)}）`, ["merge"]),
    );
  }
  report.merged = mergePlan.merged.length;

  // 3d) 同对象上限（最终判点）：生命周期与合并都跑完之后、consolidate 之前再判一次。
  // 为什么不在事件史长出时就地判（a3r2 攻击）：那时 3c 还没跑。续命会把 lastEvidenceAt 往前推、
  // 把 degraded 提回 active，planLifecycle 也会提回/降级，planMerge 还会换 id——池的排序一路在变。
  // 拿续命前的序给续命后的池背书，等于用旧账签新单。走到这里之后的取代点只剩 consolidate 一个。
  //
  // 判法不变（与 consolidatePersona 的保留序逐字同向）：候选在所属 (layer, object) 桶里连第
  // maxPerObject 名都比不过，就整条撤回——不进 map、不写账本。它从没真正成为过活事实，
  // 记一条 admit 只会让 historyAdded 冒充「人格变更」（生产曾达 admit 17723 行 / 97 个 id）。
  // 撤的是**本轮写入**，不是库里已有的行：已有的行撤回去会把旧值一起抹掉。
  let historyCapped = 0;
  let reviveCapped = 0;
  let mergeCapped = 0;
  const existingById = new Map(existing.map((e) => [e.itemId, e] as const));
  /**
   * 撤回一条本轮写入（三源共用）：撤账本行 → 恢复到库里的原值（没原值就删掉）→ 按来路回退读数。
   * 撤回的含义是「它从没成为活事实」，所以账本行必须一起撤掉——否则账本单方面宣布它存在过，
   * 就是 a3r3 在生产上抓到的那种「valid_from == valid_to」的假行。
   */
  const revokeThisTick = (id: string): "history" | "revive" | "merge" | null => {
    const source = personaDisposition.get(id);
    if (source === undefined || source === "capped") return null;
    const cur = map.get(id);
    if (!cur) return null;
    // S11（a3r3 孤儿账本行）：撤掉的必须是**这一 tick 里关于这条的全部账本行**，不只是
    // touchEntries 里那一条入场行。实测回放：事件史先 admit（touchEntries 记它），随后
    // planLifecycle 又按「无新证据」把它降级并 push 一条 degrade，等 3d 判它掉到 cap 外面时
    // 只 splice 了入场行——degrade 行留在账本里，item 却从 map 删除、永远不进 upsert，
    // 于是 soul_ledger 有 63 行、soul_persona 一行都没有（5 个 relationship:hx-* 全这样，
    // 且每 tick 重演：下一 tick 它不在库里，事件史又当新事实 admit 一次）。
    // 账本数组本来就是「本 tick 待提交」，按 itemId 全量剔除不会误伤别的条目。
    for (let i = ledger.length - 1; i >= 0; i -= 1) {
      if (ledger[i].itemId === id) ledger.splice(i, 1);
    }
    touchEntries.delete(id);
    touchedByHistory.delete(id);
    const prev = existingById.get(id);
    if (prev) {
      map.set(id, prev);
    } else {
      map.delete(id);
      // 报表面向读者：这条从没进池，就不能继续算进「本轮长出 N 条」或「准入 N 条」。
      if (source === "merge") {
        if (report.admitted > 0) report.admitted -= 1;
      } else if (typeof report.historyAdded === "number" && report.historyAdded > 0) {
        report.historyAdded -= 1;
        if (report.historyAdded === 0) delete report.historyAdded;
      }
    }
    personaDisposition.set(id, "capped");
    if (source === "history") historyCapped += 1;
    else if (source === "revive") reviveCapped += 1;
    else mergeCapped += 1;
    return source;
  };

  // 3d-1) 逐条判：候选在所属桶里连第 cap 名都比不过就整条撤回（与 consolidatePersona 的保留序同向）。
  for (const id of touchedByHistory) {
    const cur = map.get(id);
    if (!cur) continue;
    // 与 shouldAdmitIntoObjectBucket 同口径算「把自己排除之后」的桶：它自己已经在 map 里了。
    if (shouldAdmitIntoObjectBucket(map.values(), cur)) continue;
    revokeThisTick(id);
  }
  // 3d-2) 收敛：逐条判过之后，同一桶里仍可能有多条本轮新写各各胜过「旧的最差」——
  // 于是桶超额，而 consolidate 的 slice(cap) 分不清谁是新写的，会把其中某条本轮新写当场作废，
  // 账本上再出现一次 admit+invalidate 同 tick（a3r3 在生产上数到 54 组）。
  // 这里先把超额消化在本轮新写上：桶里最差的若是本轮新写，就地撤回；若是存量，留给 consolidate。
  // 3d-2 的判定抽成纯函数（planBucketOverflow）：桶分法、保留序、撤到不超额为止都在那里，
  // 这里只负责把「本轮新写」这个上下文喂进去，并逐条走撤回。
  for (const id of planBucketOverflow(map.values(), (itemId) => personaDisposition.get(itemId) !== undefined)) {
    revokeThisTick(id);
  }
  const objectCapped = historyCapped + reviveCapped + mergeCapped;
  if (historyCapped > 0) report.historyCapped = historyCapped;
  if (reviveCapped > 0) report.reviveCapped = reviveCapped;
  if (mergeCapped > 0) report.mergeCapped = mergeCapped;
  if (objectCapped > 0) {
    deps.logger?.debug?.(
      `[soul-worker] 同对象活池已满，撤回本轮写入 ${objectCapped} 条（事件史 ${historyCapped} / 续命 ${reviveCapped} / 候选过门 ${mergeCapped}；未写账本）`,
    );
  }

  // 5a-2) 结论合并（P1-1）：同 (layer, meta.object) 的活跃结论上限 3 条，超出者标失效。
  // 与上一步不是同一件事：planMerge 治「同一句话换措辞」（state→merged，留 mergedInto 可拆回），
  // 这里治「同一对象堆了太多不同结论」（state 不变，只写 validTo——每句原话都留在库里可回放）。
  // 每 tick 最多一次；无变化不落账（已失效行不再参与分组，下一 tick 不会重复取代）。
  // 走到这里还超限的，只有 3d 不覆盖的路径（生命周期降级把行提回 active、merge 换 id），
  // 以及原本就在库里、本轮没被事件史碰过的存量——照旧由 consolidate 取代并记账。
  const consolidated = consolidatePersona([...map.values()], { now, maxPerObject: PERSONA_CAP_PER_OBJECT });
  if (consolidated.superseded.length > 0) {
    const replaced = new Map(consolidated.items.map((it) => [it.itemId, it]));
    for (const s of consolidated.superseded) {
      const it = replaced.get(s.itemId);
      if (!it) continue;
      const prev = map.get(s.itemId);
      map.set(it.itemId, it);
      const object = String((it.meta ?? {}).object ?? "");
      ledger.push(
        ledgerOf(
          prev,
          it,
          now,
          deps.trigger,
          "invalidate",
          `合并：同对象超过 3 条（${it.layer}｜${object || "无对象"}）→ 保留 ${s.by}［${s.reason}］`,
          ["consolidate"],
        ),
      );
    }
    report.consolidated = consolidated.superseded.length;
  }


  // 5a-3) 同证据集同层去重（A3r5 第③条）：同一批 evidence 长出两行、措辞只差一个词，
  // planMerge 的 0.85 Jaccard 够不着（实测 0.45–0.55），consolidate 又只对 meta.object 非空生效
  // （identity 整层 object 为空直接跳过）——于是库里留下两条语义相同的现行行，
  // 靠读侧 nearDuplicateText 折叠，任何「按行回答」的读面都会答两遍。
  // 这里只取代本轮新写的那条（isNew）：历史行不改写，修复不批量翻旧账。
  const evidenceDedup = planEvidenceDuplicates([...map.values()], {
    now,
    isNew: (itemId) => personaDisposition.get(itemId) !== undefined,
  });
  if (evidenceDedup.superseded.length > 0) {
    const dedupedItems = new Map(evidenceDedup.items.map((it) => [it.itemId, it]));
    for (const s of evidenceDedup.superseded) {
      const it = dedupedItems.get(s.itemId);
      if (!it) continue;
      const prev = map.get(s.itemId);
      map.set(it.itemId, it);
      ledger.push(
        ledgerOf(
          prev,
          it,
          now,
          deps.trigger,
          "invalidate",
          `同证据集同层去重：与 ${s.by} 近乎逐字（LCS ${s.similarity.toFixed(3)}，同一批 evidence）→ 保留更早更重的那条`,
          ["evidence_duplicate"],
        ),
      );
    }
    report.evidenceDuplicate = evidenceDedup.superseded.length;
  }
  // 5a-4) 语义同义去重（L6.9，2026-11-24）：同一层里「整句换说法、说的还是同一件事」的现行行。
  // 前面四道写侧治理都够不着这件事（生产实测，见 persona.ts planSemanticDuplicates 的 JSDoc）：
  // planMerge 的 0.85 Jaccard 打不中措辞全换的同义句；consolidate 只认 meta.object 非空
  // （identity 整层 object 为空）；planEvidenceDuplicates 要求证据集完全相同（59 行有 40 个不同集）；
  // α 改写只治「改几个字」。结果是 identity 层攒到 59 条现行行，实际只有 12 个意思。
  // 判据是语义向量（cos ≥ 0.80 连边 + 代表护栏 0.66，迭代到不动点）；没有向量器就整段跳过 ——
  // 宁可不判，也不拿词面相似度冒充语义（词面阈值 0.5 会把整层串成一片）。
  // 只写 validTo，历史行不改写；幂等：落到不动点后下一轮不会再取代任何行。
  if (deps.embed !== undefined) {
    const semanticEmbedCache = new Map<string, number[]>();
    const semantic = await planSemanticDuplicates([...map.values()], {
      now,
      embed: async (text: string) => {
        const hit = semanticEmbedCache.get(text);
        if (hit !== undefined) return hit;
        const vec = Array.from(await deps.embed!(text));
        semanticEmbedCache.set(text, vec);
        return vec;
      },
    });
    if (semantic.superseded.length > 0) {
      const semanticItems = new Map(semantic.items.map((it) => [it.itemId, it]));
      for (const s of semantic.superseded) {
        const it = semanticItems.get(s.itemId);
        if (!it) continue;
        const prev = map.get(s.itemId);
        map.set(it.itemId, it);
        ledger.push(
          ledgerOf(
            prev,
            it,
            now,
            deps.trigger,
            "invalidate",
            `语义同义去重：与 ${s.by} 说的是同一件事（cos ${s.similarity.toFixed(3)}）→ 保留更重更早的那条`,
            ["semantic_duplicate"],
          ),
        );
      }
      report.semanticDuplicate = semantic.superseded.length;
    }
    report.semanticClusters = semantic.clusters;
    deps.logger?.debug?.(`[soul-worker] 语义同义去重：identity 收敛到 ${semantic.clusters} 簇，取代 ${semantic.superseded.length} 条`);
  }
  // 5b) 漂移：把「当前人格条目」与「真实行为锚（近窗记录）」比，连续低分才降级/冻结。
  // 有向量器走语义 cosine；没有则语体轨走 drift.ts 的词面回退（确定性、可离线），
  // 但判断轨（values/boundary/narrative）没有向量器就不判——措辞不同≠取舍变了，
  // 拿词面相似度冻结判断轨才是伪证据。降级/冻结的 method 会写进报告，能复核。
  if (records.length > 0 && !cadenceSkipped) {
    // 判断轨的锚 = 近窗记录（真实行为）；语体轨的锚 = **我自己说过的话**（voiceRecords 来自
    // assistant 原话）。旧实现两种轨共用近窗记录，而记录里绝大多数是用户台词：人格文本与
    // 用户措辞天然不相似，lexical 分会稳定贴地（回放实测 0.017），连续低分就把刚续命的条目
    // 重新降级——identity 每 3 天「degraded → active → degraded」空转，八层只剩 1–2 条 active。
    // R24-1：锚既要参与打分，也要能落盘回指「哪条输入」——所以按 (id, text) 成对取，
    // 不要只取 text 再从文本反查（同文本可能对应多条记录，反查会指错）。
    const recordAnchorPairs = records
      .filter((r) => typeof r.content === "string" && r.content.trim().length >= 6)
      .slice(-8)
      .map((r) => ({ id: String(r.id ?? ""), text: r.content }));
    const recordAnchors = recordAnchorPairs.map((p) => p.text);
    const voiceAnchorPairs = [...voiceRecords.entries()]
      .map(([id, t]) => ({ id, text: String(t).trim() }))
      .filter((p) => p.text.length >= 6)
      .slice(-24);
    const voiceAnchors = voiceAnchorPairs.map((p) => p.text);
    const cache = new Map<string, number[] | null>();
    const embedIfAvailable = async (text: string): Promise<number[]> => {
      const hit = cache.get(text);
      if (hit !== undefined) {
        if (hit === null) throw new Error("embed failed earlier");
        return hit;
      }
      try {
        const vec = await deps.embed!(text);
        cache.set(text, Array.from(vec));
        return Array.from(vec);
      } catch (err) {
        cache.set(text, null);
        throw err;
      }
    };
    let voiceAnchorMissing = false;
    let lexicalOnly = 0;
    let driftRepeatSkipped = 0;
    for (const layer of INJECTED) {
      const track = trackOf(layer);
      // 判断轨缺向量器时不判：宁可报 driftSkipped，也不拿「措辞不同」当「取舍变了」。
      if (!deps.embed && track === "judgment") continue;
      // 语体轨没有「我的原话」就不判：拿用户台词当语体锚等于用别人的措辞量刑，
      // 与判断轨缺向量器不判同一条原则（不伪造证据）。回放里 assistant 语料为空时
      // 语体轨本就没有可比对象，报 driftSkipped 比给一个假低分更诚实。
      const anchors = track === "judgment" ? recordAnchors : voiceAnchors;
      // R24-1：同一批锚的证据 id（判断轨=近窗记录 record_id，语体轨=我说过的话的 recordId），
      // 跟 anchorKey 一起落进 meta.lastDrift，快照据此能指回具体输入。
      const anchorIds = (track === "judgment" ? recordAnchorPairs : voiceAnchorPairs)
        .map((p) => p.id)
        .filter((id) => id !== "");
      if (anchors.length === 0) {
        voiceAnchorMissing = true;
        continue;
      }
      // A1 Round9 CP5：同一批锚重复投票不算新观测。旧实现每 tick 都重新打分并 push 进
      // driftHistory——输入一字未变，分数自然一字不变，却能把 trailingBelow 堆到阈值，
      // 于是「零新证据」也会让卡文本/版本变化（降级甚至冻结）。这里按锚集合指纹去重：
      // 锚没换就跳过该层，只有行为窗口真的变了才继续计分。
      const anchorKey = createHash("sha1").update(anchors.join("\u0000")).digest("hex").slice(0, 16);
      // P1-1 残留（P1-2 顺带修）：已被取代（validTo 非空）的行不再当漂移候选。
      // 否则它们明明不进注入，却仍占 drift 预算、被降级/冻结并多写账本——读侧看不见的迁移。
      // 失效判据与 orderForRender 共用 persona.ts 的 hasValidTo，不复制第二份判断。
      const layerItems = [...map.values()]
        .filter((i) => i.layer === layer && (i.state === "active" || i.state === "degraded") && !hasValidTo(i))
        .sort((a, b) => b.weight - a.weight)
        .slice(0, 6);
      for (const it of layerItems) {
        const lastDrift = (it.meta as { lastDrift?: { anchorKey?: string } } | undefined)?.lastDrift;
        if (lastDrift?.anchorKey === anchorKey) {
          driftRepeatSkipped += 1;
          continue;
        }
        try {
          const v = await measureDrift({
            layer,
            anchors,
            text: it.text,
            ...(deps.embed ? { embed: embedIfAvailable } : {}),
            history: it.driftHistory ?? [],
            config: cfg,
          });
          const next: PersonaItem = {
            ...it,
            driftHistory: pushDrift(it.driftHistory, v.score, cfg.driftHistorySize),
            meta: {
              ...(it.meta ?? {}),
              lastDrift: {
                score: Number(v.score.toFixed(4)),
                track: v.track,
                verdict: v.verdict,
                at: now,
                method: v.method,
                anchorKey,
                ...(anchorIds.length > 0 ? { anchorIds: anchorIds.slice(0, 8) } : {}),
              },
            },
          };
          // 词面分只观测、不改状态：没有人格向量时，蒸馏句与原始台词的 lexical 相似度恒贴地
          // （回放实测 0.017–0.025），拿它降级/冻结就是伪证据——与「判断轨缺向量器不判」同一条原则。
          // 有 embedding（语义 cosine）时才允许迁移；meta.lastDrift 与 report.drift 照记，可复核。
          const act = v.method === "embedding";
          if (!act) lexicalOnly += 1;
          // 判断轨冻结；语体轨允许自我复位，只降不冻（drift.ts 的 canSelfReset 是单一事实源）。
          // 冻结统一走 freezeItem：状态 + 权重×0.5 + validTo 一起落，避免「状态已冻结但权重/有效期没变」的半迁移。
          // A1（2026-11-20）：声明层只记账不冻结，避免「判据说失效、卡面仍按 declared 注入」的自相矛盾。
          const declaredHold = isDeclaredLayerHold(layer, v.verdict, act);
          if (declaredHold) {
            ledger.push(
              ledgerOf(
                it,
                next,
                now,
                deps.trigger,
                "drift",
                `声明层不随漂移冻结（hold）：${v.method} score=${v.score.toFixed(3)} 连续 ${v.consecutive} 次`,
                ["drift_hold_declared"],
              ),
            );
          }
          if (act && v.verdict === "freeze" && !canSelfReset(v.track) && !declaredHold) Object.assign(next, freezeItem(next, now));
          else if (act && v.verdict !== "ok" && next.state === "active") {
            next.state = "degraded";
            next.weight = Number((next.weight * cfg.degradeWeightFactor).toFixed(3));
          }
          report.drift.push({
            layer,
            itemId: it.itemId,
            score: Number(v.score.toFixed(4)),
            track: v.track,
            verdict: v.verdict,
            consecutive: v.consecutive,
            method: v.method,
          });
          // A1（2026-11-20）：账本只在「状态/权重真变」或「声明层 hold」时落 drift 行，
          // 而 meta.lastDrift 每次投票都写。快照 provenance 透的是 lastDrift，读的人会以为
          // 「有 lastDrift 就该有账本行」（实测 88 条带 lastDrift 的行里 41 条对不上账本）。
          // 这里把本次投票是否真的落了一条 drift 账本行记进 lastDrift.migrated，让快照自证；
          // 不放大账本（drift 行从 493 涨到数千行的代价不值得）。
          const driftMigrated = declaredHold || next.state !== it.state || next.weight !== it.weight;
          const driftMeta = (next.meta as { lastDrift?: Record<string, unknown> }).lastDrift;
          if (driftMeta) driftMeta.migrated = driftMigrated;
          if (next.state !== it.state || next.weight !== it.weight) {
            // A3r3（2026-11-22）：这一行过去无论落到什么状态都写 action "drift"，
            // 于是生产 soul_ledger 里 action='degrade' 长期是 0 条，而 soul_persona 有 74 条
            // 活降级行——「条目为什么降级」在账本里查不到，只能靠 reason 字符串反推。
            // 降级是独立事实（和漂移判定不是同一件事：判定可被 hold、可只降不冻），
            // 落到 degraded 就按 degraded 记，gates 保留 drift_<verdict> 说明来路；
            // 只改权重/冻结的仍记 drift，避免把冻结与降级混成一种行。
            const driftAction = next.state === "degraded" && it.state === "active" ? "degrade" : "drift";
            ledger.push(
              ledgerOf(
                it,
                next,
                now,
                deps.trigger,
                driftAction,
                // r7a1：reason 必须写**实际落到的状态**，不是判定结论。
                // 声明层 hold 与 canSelfReset 都会让「判 freeze」最终只落 degraded，
                // 旧实现照 verdict 写 → 生产 284 行写着「→ freeze」而条目其实是 degraded。
                `漂移 ${v.method} score=${v.score.toFixed(3)} 连续 ${v.consecutive} 次：判定 ${v.verdict} → 实际 ${next.state}`,
                [`drift_${v.verdict}`],
              ),
            );
          }
          // 回滚生产者：漂移判成 freeze/degrade 且点名到具体条目时，写一条可执行的回滚请求，
          // 让本轮稍后（下一 tick）的点名回滚消费者有真实生产者——此前 rollback 账本在生产上
          // 永远是 0 条，消费者空转。幂等锚 = itemId + 变更前快照哈希：同一处漂移反复判
          // freeze/degrade 时 entryId 相同（soul_ledger 是 INSERT OR IGNORE），不会每 tick
          // 重复排一次；消费者只按 itemId 单条回滚，不做全量回滚。
          // 只有**本轮真迁移**（method=embedding 且状态/权重变了）才排回滚请求。
          // 旧实现只看 next.state：词面分只观测时条目可能已被 lifecycle 降级，
          // 这里仍写「漂移 lexical → degrade」并点名回滚——账本把降级误记到漂移账上。
          const migrated = act && (next.state !== it.state || next.weight !== it.weight);
          if (migrated && (next.state === "frozen" || next.state === "degraded")) {
            const beforeHash = itemHashOf(it);
            ledger.push({
              entryId: `rbq-${it.layer}-${it.itemId}-${beforeHash}`,
              at: now,
              trigger: deps.trigger,
              layer: it.layer,
              itemId: it.itemId,
              action: "rollback",
              beforeHash,
              afterHash: itemHashOf(next),
              gates: ["rollback_requested"],
              reason: `漂移点名单条回滚：${v.method} score=${v.score.toFixed(3)} 连续 ${v.consecutive} 次 → ${
                next.state === "frozen" ? "freeze" : "degrade"
              }，恢复该条最后一次非回滚变更前的快照`,
              evidenceIds: it.evidenceIds,
              before: it,
            });
          }
          map.set(next.itemId, next);
        } catch (err) {
          deps.logger?.warn?.(
            `[soul-worker] drift skipped for ${it.itemId}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }
    if (!deps.embed) {
      report.driftSkipped = "判断轨缺向量器（只跑语体轨词面回退，不拿词面相似冻结取舍）";
    }
    if (voiceAnchorMissing) {
      report.driftSkipped = [report.driftSkipped, "语体轨缺「我的原话」（assistant 语料为空，不拿用户台词当语体锚）"]
        .filter(Boolean)
        .join("；");
    }
    if (lexicalOnly > 0) {
      report.driftSkipped = [report.driftSkipped, `词面分只观测（无向量器，${lexicalOnly} 条计入报告但不迁移状态）`]
        .filter(Boolean)
        .join("；");
    }
    if (driftRepeatSkipped > 0) {
      report.driftSkipped = [report.driftSkipped, `同一批锚重复投票（${driftRepeatSkipped} 条，无新行为不重复计分）`]
        .filter(Boolean)
        .join("；");
    }
  } else {
    report.driftSkipped = cadenceSkipped ? `节流未到期：${cadenceSkipped}` : "无近窗记录作行为锚";
  }

  const items = [...map.values()];
  // 拒绝数=拒绝清单长度（单一口径）。此前 report.rejected 从未被赋值，日志恒 rejected=0：
  // 生产上 4 条超长红线被 too_long 判死也显示 0 拒绝——静默丢失在观测面上完全不可见。
  report.rejected = report.rejections.length;
  // 拒绝原因分布：判据调得对不对，先看拒的都是什么。只打总数等于把调参依据扔掉。
  const codeCount = new Map<string, number>();
  for (const r of report.rejections) {
    for (const c of r.codes) codeCount.set(c, (codeCount.get(c) ?? 0) + 1);
  }
  report.rejectTop = [...codeCount.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([code, count]) => ({ code, count }));
  // 跨轮拒绝分布：rejections 只覆盖本轮，判据是否系统性误杀要看账本聚合。
  // 该聚合此前只有单测调用，生产日志永远只有「这一轮拒了几条」。
  if (typeof store.soulRejectionStats === "function") {
    try {
      report.rejectHistory =
        (await Promise.resolve(store.soulRejectionStats(deps.tenant, { sinceDays: 30 }))) ?? [];
    } catch (err) {
      deps.logger?.warn?.(
        `[soul-worker] soulRejectionStats failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  for (const layer of INJECTED) {
    report.budgets.push(renderLayerWithBudget(layer, items.filter((i) => i.layer === layer), cfg).report);
  }

  // 6) 心境积分（确定性；无信号也回归基线）
  if (
    typeof store.readSoulState === "function" &&
    typeof store.writeSoulState === "function"
  ) {
    try {
      const prevState = (await Promise.resolve(store.readSoulState(deps.tenant))) as
        | {
            valence?: number;
            arousal?: number;
            baselineValence?: number | null;
            baselineArousal?: number | null;
            dominance?: number | null;
            baselineDominance?: number | null;
            sampleCount?: number | null;
            topValue?: string | null;
            turnSeq?: number | null;
            updatedAt?: string;
            emotionObject?: string | null;
            emotionLabel?: string | null;
            emotionIntensity?: number | null;
            emotionAt?: string | null;
          }
        | null;
      // ADR-0032 E6：心境进料唯一来源 = soul_emotions 里还没被积分过的 after 读数
      // （POST /v3/soul/turn 的自评在请求路径里写的行）。soul_episodes 与 l1_records 不再进心境：
      // 前者是「他做了什么」的事件史，后者是抽取器的粗读数，两者过去都被规则链再判一次情绪，
      // 与自评读数叠在一起就是同一件事记两遍功。
      const pendingReadings: SoulEmotionRecord[] =
        typeof store.listSoulEmotionsForMood === "function"
          ? ((await Promise.resolve(
              store.listSoulEmotionsForMood(deps.tenant, { limit: 200, atOrBefore: now }),
            )) as SoulEmotionRecord[])
          : [];
      const readingEvents = pendingReadings.map((r) => emotionEventFromReading(r, cfg));
      const events = readingEvents;
      const prevMood: MoodState | null =
        prevState && typeof prevState.valence === "number" && typeof prevState.arousal === "number"
          ? {
              valence: prevState.valence,
              arousal: prevState.arousal,
              // 基线沿用既有行（旧行无基线列时按「缺省基线」计，不把当前值伪装成基线偏移）。
              baselineValence: typeof prevState.baselineValence === "number" ? prevState.baselineValence : 0,
              baselineArousal: typeof prevState.baselineArousal === "number" ? prevState.baselineArousal : 0.3,
              ...(typeof prevState.dominance === "number" ? { dominance: prevState.dominance } : {}),
              ...(typeof prevState.baselineDominance === "number" ? { baselineDominance: prevState.baselineDominance } : {}),
              updatedAt: prevState.updatedAt ?? now,
              sampleCount: prevState.sampleCount ?? 0,
            }
          : null;
      // P5：心境动力学——先积分（快情绪 → 慢心境），再做「自我调节」：偏离基线超过阈值时
      // 只回收超出部分的一档（不是清零，也不是不拉）。调节幅度单独记账，读面看得见
      // 「今天的心境被拉回过一次」，而不是一个说不清来源的现值。
      // 阶段 1.5（2026-11-23）二次修正：把有效半衰期喂进**积分本身**，而不是只写进落库列。
      // 首版只改了写库那一行与读侧衰减，integrateMood 内部仍读 cfg.moodHalfLifeHours
      // （emotion.ts:850 的 priorWeight），于是两个人格的心境更新逐点相同 ——
      // 曲线模拟 identicalCurves=true 就是这个错法的证据：显示层变了，状态方程没变。
      // 现在按「上一轮心境 × 本轮人格」先算倍率，再拿它当积分用的半衰期。
      const moodTemperament = traitDeclaredForMood ? temperamentFromState(traitStateForMood) : null;
      const preScale = moodHalfLifeScale(prevMood ?? { arousal: 0.3, baselineArousal: 0.3 }, moodTemperament);
      const effectiveHalfLifeHours = normalizeMoodHalfLife(
        normalizeMoodHalfLife(cfg.moodHalfLifeHours) * preScale,
      );
      const integrated = integrateMood(prevMood, events, now, {
        ...cfg,
        moodHalfLifeHours: effectiveHalfLifeHours,
      });
      // 进入调节的判定要在拉回之前算：curRegDev 是本 tick 尚未被回收的偏离。
      const curRegDev = Math.max(
        Math.abs(integrated.valence - integrated.baselineValence),
        Math.abs(integrated.arousal - integrated.baselineArousal),
      );
      const regulation = regulateMood(integrated);
      const mood = regulation.mood;
      // A2 Round13 复核：regulateMood 在 |dev|≥0.35 期间每个 tick 都 applied，旧条件
      // 于是每 10 分钟写一条 regulation（生产 1 小时 6 条）。调节是「进入调节」这个事件，
      // 不是每个 tick 的状态：只在上一轮还没越线、这一轮越线时记一笔；继续调节不再刷行。
      const prevRegDev = prevState
        ? Math.max(
            Math.abs((prevState.valence ?? 0) - (prevState.baselineValence ?? 0)),
            Math.abs((prevState.arousal ?? 0) - (prevState.baselineArousal ?? 0)),
          )
        : 0;
      // 半衰期口径 36–168h、默认 48h：写库前夹一次，读侧用同一函数复算（两边同一把尺）。
      //
      // 阶段 1.5（2026-11-23）：半衰期不再只是配置常量。判据 2 要求「情绪有惯性与恢复」，
      // D3 要求「同一串刺激打到两种人格，曲线可判读地不同」。此前两个人格拿到同一串刺激
      // 必然得到同一条曲线（半衰期恒定），所以这里乘一层 moodHalfLifeScale：
      // 唤醒越高衰减越快、低亲和人格挂得久、高亲和人格恢复快。倍率有界 0.5–2，
      // 乘完再按 36–168 夹一次 —— 读侧照旧过 normalizeMoodHalfLife，两边同一把尺。
      // 落库的就是**上面那次积分真正用的**那个值，不再拿 integrated 重算一遍。
      // 落的和用若是两个来源，读侧按库里的半衰期做前向衰减、账本 note 又按另一个值说话，
      // 就会出现「同一条心境三个数」——那类毛病在 a2r7（decay note 左右值不同源）已经吃过一次。
      const moodHalfLifeHours = effectiveHalfLifeHours;
      // 心境原因必须与心境同向、且对象短到能进一句话：否则「整体偏积极」却拿
      // 「被纠正」当原因，判断偏移会自相矛盾；L1 摘要任务句（>20 字）也不能当对象。
      const ranked = activeEmotions(events, now);
      const usable = (e: { object: string }) => isReusableAffectObject(e.object);
      // 原因按「还在影响」排序，不按心境总符号过滤。
      // 总基调偏正时，最近一次被当面指出的错仍然是原因，抹掉就又变成空原因。
      // 半衰期把昨天的事件衰减到阈值下之后，原因不能跟着消失：
      // 取最近一条仍说得出对象的事件，强度用衰减后的值（可能很小，渲染侧再决定写不写）。
      const latestCause = [...events]
        .filter(usable)
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
      // 原因会过期：活着的优先，退场的只在还没到判据时兜底，都过期就不写原因。
      // 旧实现只要窗口里还有一条说得出口的对象就写「因为 X 正在消退」，
      // 于是同一句话挂了 24 天、强度千分之七还在当解释。
      const top = pickCurrentEmotion(ranked, latestCause, now);
      // 写入侧门：情绪表里的 object 可能是历史脏值（修复前的「你说」），
      // 读成原因前按可复用对象再筛一遍，不合格宁可不写原因。
      const topObject = top && isReusableAffectObject(top.object) ? top.object : null;
      const prevObject =
        prevState?.emotionObject && isReusableAffectObject(prevState.emotionObject) ? prevState.emotionObject : null;
      // ADR-0032 E6：强度不再由代码按半衰期衰减。读数写进来时是 |v|；之后只有两种结局——
      // 下一轮又读出一条新的，或模型自己判断「那次已经过去了」。代码不替它算衰减，
      // 也不做「过期」判据（半衰期是心理学假设，不是事实）。
      const carriedIntensity =
        !top &&
        prevObject !== null &&
        prevState?.emotionLabel &&
        typeof prevState.emotionIntensity === "number"
          ? prevState.emotionIntensity
          : null;
      // 落库失败不能连累整轮：情绪表与打标都要以「心境确实写进去了」为前提，
      // 所以先把成败记下来，后面按它决定打不打标（不打标 = 下一 tick 重试这批事件）。
      let moodPersisted = true;
      try {
      await Promise.resolve(
        store.writeSoulState(deps.tenant, {
          valence: mood.valence,
          arousal: mood.arousal,
          // 基线也落库：渲染侧（auto-recall → renderMoodLine）要读它才能说「比基线偏低」。
          baselineValence: mood.baselineValence,
          baselineArousal: mood.baselineArousal,
          ...(typeof mood.dominance === "number" ? { dominance: mood.dominance } : {}),
          ...(typeof mood.baselineDominance === "number" ? { baselineDominance: mood.baselineDominance } : {}),
          sampleCount: mood.sampleCount,
          topValue: prevState?.topValue ?? undefined,
          turnSeq: (prevState?.turnSeq ?? 0) + 1,
          // 心境原因：写「正在影响我的那条情绪」的对象与衰减后强度，注入侧才说得出
          // 「因为『假绿』反复出问题」。S5：强度过期（半衰期×6）后对象锚保留——
          // 情绪退了，但「上次因为什么」仍是可回指的事实；intensity 置空才是过期信号，
          // 读侧据此不再说「正在影响」，也不会把对象史一起抹掉。
          // 落库前再门一次：库里可能还有修复前写进去的空对象（「你说」「我在对话中说明…」），
          // 直接照抄会让心境行长期挂着一条没有内容的理由。对象不合格就当没有原因，
          // 标签/强度保留（它们是读数，不冒充原因）。
          // A2r9（2026-11-23 生产实测）：本轮有活情绪但它抽不出对象时，不许回落到上一条情绪的对象。
          // soul_state 里因此出现 label=踏实、object=特别不开心——两个不同事件的两半拼成一句，
          // 卡上要么印「踏实，冲着特别不开心」（自相矛盾），要么被极性对账整段挡掉（丢对象）。
          // 上一轮的对象只在**本轮没有活情绪**时才作为「上次因为什么」的锚保留。
          emotionObject: topObject ?? (top ? null : prevObject),
          emotionLabel: top?.label ?? prevState?.emotionLabel ?? null,
          emotionIntensity: top ? Math.abs(top.valence) : carriedIntensity,
          emotionAt: top?.at ?? prevState?.emotionAt ?? null,
          updatedAt: now,
        }),
      );
      } catch (err) {
        moodPersisted = false;
        deps.logger?.warn?.(
          `[soul-worker] writeSoulState failed (non-fatal, episodes stay unmarked): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      // P5：慢心境落表——soul_mood_state（按租户一行当前态）+ soul_mood_events（append-only 账本）。
      // soul_state 回答「这一轮什么心境」，mood_state 回答「这几天什么心境」：带 half_life_hours
      // 与原因事件 id，衰减在读取时复算（写一次 UPDATE 就再也算不出「三天前是多少」）。
      // 落库失败只降级，不连累情绪表——绝不假装写成功。
      let moodStateWritten = false;
      let moodEventInserted = 0;
      // 本轮账本「有着落」的行数 = 新写进去的 + 本来就在的（重试 / 同毫秒重放）。
      // 只看 inserted 分不清「上一轮已写过」与「被拒」，两种错判都真发生过：
      // 前者让人以为账本永远缺行，后者让缺口被当成写完了。
      let moodEventAccounted = 0;
      const moodCauseIds = pendingReadings.map((r) => r.episodeId).filter((id) => id !== "");
      // A2 Round28：衰减记账锚要读「上次记账时的偏离」，不能拿上一 tick 的落库值当锚——
      // 10 分钟一 tick 时单步只退约 7e-4，永远跨不过 0.01 档（生产 70.6h 空档、decay 0 条）。
      // 读失败只记 warn：锚丢了会多记一行「重新起锚」，不会伪造衰减。
      // 读位置往前挪了（A2 Round40）：强度回填也要用这一行，不能等到落库前才读。
      const prevMoodRow = store.readSoulMoodState
        ? await Promise.resolve(store.readSoulMoodState(deps.tenant)).catch((err: unknown) => {
            deps.logger?.warn?.(
              `[soul-worker] readSoulMoodState failed (non-fatal, decay anchor restarts): ${err instanceof Error ? err.message : String(err)}`,
            );
            return null;
          })
        : null;
      // 强度 = 本轮仍在影响我的情绪的平均衰减强度。
      // A2 Round40（2026-11-22 攻击）：**本轮没有活情绪时不能写 0**。生产实测 soul_mood_state 9 行
      // intensity 全 0、卡面情绪行只在有新刺激的那一拍活得下来——「当时很不安」与「不安已经淡了」
      // 在读侧是两件事（读侧门 intensity>0.01 才写情绪行），写 0 把前者也说成了后者。
      // 这里按心境自己的半衰期把上次的强度衰减到 now：没有新刺激就只是变淡，不是凭空消失。
      const prevMoodIntensity =
        prevMoodRow && Number.isFinite(prevMoodRow.intensity) && prevMoodRow.intensity > 0
          ? (() => {
              const fromMs = Date.parse(String(prevMoodRow.updated_at ?? ""));
              const toMs = Date.parse(now);
              const hours = Number.isFinite(fromMs) && Number.isFinite(toMs) && toMs > fromMs ? (toMs - fromMs) / 3_600_000 : 0;
              return prevMoodRow.intensity * Math.pow(0.5, hours / moodHalfLifeHours);
            })()
          : 0;
      const moodIntensityNow =
        ranked.length === 0
          ? prevMoodIntensity
          : Math.min(1, ranked.reduce((sum, e) => sum + Math.abs(e.valence), 0) / ranked.length);
      // 旧心境到 now 的自然衰减：用来区分「我变了」与「它本来就会退」。
      const prevDecayed =
        prevState && typeof prevState.valence === "number" && typeof prevState.arousal === "number"
          ? decayMoodTowardBaseline(
              {
                valence: prevState.valence,
                arousal: prevState.arousal,
                baselineValence: mood.baselineValence,
                baselineArousal: mood.baselineArousal,
                updatedAt: prevState.updatedAt ?? now,
              },
              now,
              moodHalfLifeHours,
            )
          : null;
      const moodEventRows: SoulMoodEventInsert[] = [];
      const pushMoodEvent = (
        kind: "appraisal" | "regulation" | "decay",
        deltaValence: number,
        deltaArousal: number,
        deltaIntensity: number,
        causeIds: string[],
        note: string,
      ): void => {
        moodEventRows.push({
          id: soulMoodEventId(now, kind, deps.tenant),
          at: now,
          kind,
          label: top?.label ?? null,
          delta_valence: Number(deltaValence.toFixed(6)),
          delta_arousal: Number(deltaArousal.toFixed(6)),
          delta_intensity: Number(deltaIntensity.toFixed(6)),
          cause_event_ids_json: JSON.stringify(causeIds),
          note,
        });
      };
      if (moodPersisted) {
        const fromValence = prevDecayed?.valence ?? mood.baselineValence;
        const fromArousal = prevDecayed?.arousal ?? mood.baselineArousal;
        // 积分量按「本轮新读进的 after 读数条数」记：读数只有一条来源，不再分通道。
        const tickEventCount = events.length;
        if (tickEventCount > 0) {
          pushMoodEvent(
            "appraisal",
            mood.valence - fromValence,
            mood.arousal - fromArousal,
            moodIntensityNow,
            moodCauseIds,
            `按 ${tickEventCount} 条自评读数积分`,
          );
        }
        // A2 Round28：衰减账本按「累计未记账的纯衰减量」记，不按单 tick 落差，也不按落库值差。
        // 单 tick 只退约 7e-4，永远跨不过 0.01 档；而落库值差会把自我调节的拉回算成衰减。
        const tickDecayValence =
          prevState && prevDecayed ? Math.abs((prevState.valence ?? 0) - prevDecayed.valence) : 0;
        const tickDecayArousal =
          prevState && prevDecayed ? Math.abs((prevState.arousal ?? 0) - prevDecayed.arousal) : 0;
        const decayStep = stepMoodDecayLedger({
          previous: {
            pendingValence: typeof prevMoodRow?.decay_pending_valence === "number" ? prevMoodRow.decay_pending_valence : null,
            pendingArousal: typeof prevMoodRow?.decay_pending_arousal === "number" ? prevMoodRow.decay_pending_arousal : null,
            since: typeof prevMoodRow?.decay_pending_since === "string" ? prevMoodRow.decay_pending_since : null,
          },
          perTickValence: tickDecayValence,
          perTickArousal: tickDecayArousal,
          directionValence: (prevState?.valence ?? mood.valence) - mood.baselineValence,
          directionArousal: (prevState?.arousal ?? mood.arousal) - mood.baselineArousal,
          now,
          minDrop: MOOD_DECAY_LEDGER_MIN_DROP,
        });
        if (decayStep.decay) {
          // 没有新事件也会退：这条账本行让「三天没动静、心境自己降了一半」在表里看得见。
          pushMoodEvent(
            "decay",
            decayStep.decay.deltaValence,
            decayStep.decay.deltaArousal,
            0,
            [],
            // A2r4（2026-11-23）：叙述必须与 delta 同源。旧写法把「偏离 X → Y」算成
            // (prevState.valence - mood.baselineValence) → (mood.valence - mood.baselineValence)，
            // 而 prevState 是未衰减的落库值、mood 含调节与 heal，基线一漂两端可同号，
            // 于是印出「-0.30 → -0.30」配着正 delta（生产实测）——读者按句子算不出这笔账。
            // 改成打印绝对效价（与 delta_valence 同一个减法），句子与数字永远对得上。
            `${tickEventCount > 0 ? `本 tick 另有 ${tickEventCount} 条新事件（已单独记 appraisal）` : "无新事件"}；${Math.max(0.1, Math.round(decayStep.decay.hours * 10) / 10)}h 内按半衰期 ${Math.round(moodHalfLifeHours)}h 累计纯衰减 ${Math.abs(decayStep.decay.deltaValence).toFixed(3)}（衰减部分 ${(prevState?.valence ?? mood.valence).toFixed(3)} → ${((prevState?.valence ?? mood.valence) + decayStep.decay.deltaValence).toFixed(3)}；本 tick 落库效价 ${mood.valence.toFixed(3)}）`,
          );
        }
        // A2 Round21：单看「上一 tick 没越线」在阈值附近会反复成立，改带回滞；
        // 下限钉在 trigger 的带宽上（0.30），不是回落到 0.25 —— 后者的真实穿越点是 0.293，会一次都不记。
        if (regulation.applied && isMoodRegulationEntry(prevRegDev, curRegDev)) {
          pushMoodEvent(
            "regulation",
            regulation.deltaValence,
            regulation.deltaArousal,
            0,
            moodCauseIds,
            "偏离基线超阈：只回收超出部分（约 20%），不归零",
          );
        }
        try {
          await Promise.resolve(
            store.writeSoulMoodState?.(deps.tenant, {
              label: top?.label ?? "平静",
              valence: mood.valence,
              arousal: mood.arousal,
              intensity: moodIntensityNow,
              half_life_hours: moodHalfLifeHours,
              cause_event_ids_json: JSON.stringify(moodCauseIds),
              decay_pending_valence: decayStep.pendingValence,
              decay_pending_arousal: decayStep.pendingArousal,
              decay_pending_since: decayStep.since,
              updated_at: now,
            }) ?? null,
          );
          moodStateWritten = true;
        } catch (err) {
          deps.logger?.warn?.(
            `[soul-worker] writeSoulMoodState failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        if (moodStateWritten && moodEventRows.length > 0 && typeof store.commitSoulMoodEvents === "function") {
          try {
            const res = await Promise.resolve(store.commitSoulMoodEvents(deps.tenant, moodEventRows));
            moodEventInserted = res?.inserted ?? 0;
            moodEventAccounted = moodEventInserted + (res?.present ?? 0);
            // 写进 0 行而不是抛错：被拒时账本会静默缺口，而心境已经推进了。
            // 缺口必须留痕，否则「心境变过、账本上没有」永远查不出来。
            if (moodEventAccounted < moodEventRows.length) {
              deps.logger?.warn?.(
                `[soul-worker] soul_mood_events 本轮 ${moodEventRows.length} 行只落 ${moodEventAccounted} 行（id 冲突或写入被拒），心境已推进、账本有缺口`,
              );
            }
          } catch (err) {
            deps.logger?.warn?.(
              `[soul-worker] commitSoulMoodEvents failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
      }
      // 账本没着落（被拒 / 只落了一部分）就不打标：这批事件下一 tick 重试，缺口不会被
      // 「已积过」永久掩掉。没有账本实现的旧 store 退回旧口径，不能因为缺能力就永远不推进。
      const ledgerSupported = typeof store.commitSoulMoodEvents === "function";
      const ledgerOk =
        !ledgerSupported || moodEventRows.length === 0 || moodEventAccounted >= moodEventRows.length;
      const moodIntegrated = moodPersisted && ledgerOk;
      if (moodPersisted && !ledgerOk) {
        deps.logger?.warn?.(
          `[soul-worker] 心境账本未着落（${moodEventAccounted}/${moodEventRows.length}），${pendingReadings.length} 条读数保持未打标，下一 tick 重试`,
        );
      }
      // 本轮真正积进心境的读数条数（心境与账本都落库）；写失败记 0。
      report.moodEpisodesIntegrated = moodIntegrated ? pendingReadings.length : 0;
      // 打标只在心境落库成功之后做：写失败就停在未打标态，下一 tick 重试，不丢读数
      // （重复积一次的代价是权重偏一点，漏一条是永久缺）。
      // ADR-0032 E12：这里不再造 soul_emotions 行——读数由 POST /v3/soul/turn 的自评
      // 在请求路径里写（before/after 两行 + evidence_quote）。旧实现在这里按规则链再判
      // 一遍情绪并落表，等于同一轮有两个写者。
      if (moodIntegrated && pendingReadings.length > 0 && typeof store.markSoulEmotionsMoodIntegrated === "function") {
        try {
          await Promise.resolve(
            store.markSoulEmotionsMoodIntegrated(deps.tenant, pendingReadings.map((r) => r.episodeId), now),
          );
        } catch (err) {
          deps.logger?.warn?.(
            `[soul-worker] markSoulEmotionsMoodIntegrated failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      const labels: Record<string, number> = {};
      for (const e of readingEvents) labels[e.label] = (labels[e.label] ?? 0) + 1;
      report.mood = {
        mood,
        line: renderMoodLine(mood, { emotion: top, threshold: cfg.moodDeviationThreshold * 0.5 }),
        activeEmotions: activeEmotions(events, now).length,
        written: true,
        labels,
        ...(moodGateObs ? { gate: moodGateObs } : {}),
        moodState: {
          written: moodStateWritten,
          valence: mood.valence,
          arousal: mood.arousal,
          halfLifeHours: moodHalfLifeHours,
          events: moodEventInserted,
          decayedValence: prevDecayed?.valence ?? mood.baselineValence,
          regulated: regulation.applied,
        },
      };
    } catch (err) {
      report.mood = {
        mood: null as unknown as MoodState,
        line: "",
        activeEmotions: 0,
        written: false,
        skipped: err instanceof Error ? err.message : String(err),
      };
    }
  } else {
    report.mood = { mood: null as unknown as MoodState, line: "", activeEmotions: 0, written: false, skipped: "store 缺 readSoulState/writeSoulState/recentAffectSignals" };
  }

  // 6b) 节流锚点：到期并跑过整合才记，否则每 tick 都会重置窗口。
  if (deps.trigger === "lifecycle" && !cadenceSkipped) {
    ledger.push({
      entryId: `led-cadence-${now}`,
      at: now,
      trigger: deps.trigger,
      layer: "all",
      action: "cadence",
      gates: ["cadence"],
      reason: `整合周期到期（${cfg.updateIntervalHours}h）：本轮已跑 LLM 改写与漂移`,
      evidenceIds: [],
    });
  }

  // 7) 落库（条目 + 账本，单事务）
  if (typeof store.commitSoulPersona !== "function") {
    return { ...report, skipped: "store.commitSoulPersona 缺失" };
  }
  // S6：红线投影与 persona/账本同事务。读的是表单侧 Active 红线（逐字），
  // 行数/总字符上限复用卡渲染同一套 clampRedlines，避免「卡里 30 行、槽里 40 行」。
  let strictRule: string | undefined;
  if (deps.readAgentProfile) {
    try {
      const profile = await deps.readAgentProfile(deps.tenant.agentId);
      const active = (profile?.redlines ?? []).filter((r) => r && r.active !== false && typeof r.text === "string" && r.text.trim() !== "");
      if (active.length > 0) {
        // 判据 9 / spec §5 超限处理：① 相似合并（相等/相似≥0.85/互为子串只留更早一条），
        // ② 仍超 30 行或 2600 字则按「最近追加优先」截断渲染 —— 两条都记账本、都不物理删除。
        // 表单侧已硬拒 >30/>2600（agent-profile.ts validateAgentPersonaInput），这里兜的是
        // 历史数据/直写 metadata 的入口；账本按「合并签名」去重，避免每 tick 刷同样的行。
        const merged = mergeDuplicateRedlines(active.map((r) => ({ text: r.text, active: true, createdAt: r.createdAt ?? "" })));
        const clampWarnings: string[] = [];
        const lines = clampRedlines(merged.rows, clampWarnings);
        strictRule = lines.map((l) => `- ${l}`).join("\n");
        report.redlines = { active: active.length, projected: lines.length, merged: merged.merged.length, retired: clampWarnings.length };
        const signature = JSON.stringify({
          merged: merged.merged.map((m) => [m.kept, m.dropped]),
          warnings: clampWarnings,
        });
        try {
          // A3r6（2026-11-23）：红线合并账本的去重签名也要按租户分开 —— 不同 agent 的红线集不同，
          // 共用一个签名会让「A 已经记过这笔合并」把 B 的记录吞掉。
          const seenRaw = await scopedMetaGet("redlineOverflowSignature");
          const seen = seenRaw === "" ? undefined : seenRaw;
          if (seen !== signature) {
            for (const m of merged.merged) {
              ledger.push({
                entryId: `led-redline-merge-${now}-${m.sim.toFixed(2)}`,
                at: now,
                trigger: deps.trigger,
                layer: "boundary",
                action: "merge",
                gates: ["redline_merge"],
                reason: `红线相似合并（相似度 ${m.sim.toFixed(2)}）：保留「${m.kept.slice(0, 20)}」，并掉来源「${m.dropped.slice(0, 20)}」`,
                evidenceIds: [],
              });
            }
            for (const w of clampWarnings) {
              ledger.push({
                entryId: `led-redline-retire-${now}-${w.length}`,
                at: now,
                trigger: deps.trigger,
                layer: "boundary",
                action: "budget_omit",
                gates: ["redline_overflow"],
                reason: `红线超限（不物理删除，仅不渲染）：${w}`,
                evidenceIds: [],
              });
            }
            await scopedMetaSet("redlineOverflowSignature", signature);
          }
        } catch (err) {
          deps.logger?.warn?.(`[soul-worker] redline ledger failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`);
        }
      } else {
        report.redlines = { active: 0, projected: 0, skipped: "no_active_redline" };
      }
    } catch (err) {
      deps.logger?.warn?.(`[soul-worker] readAgentProfile failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`);
      report.redlines = { active: 0, projected: 0, skipped: err instanceof Error ? err.message : String(err) };
    }
  } else {
    report.redlines = { active: 0, projected: 0, skipped: "no_profile_source" };
  }
  const res = await store.commitSoulPersona(deps.tenant, { upsert: items, ledger }, strictRule ? { strictRule } : undefined);
  report.stored = true;
  report.ledgerEntries = res.ledgered;

  // P2-H：人物档案（「他」的层）。放在「我」的 commit 之后、卡组装之前，所以本轮新档案
  // 会进同一张卡；失败只记账不抛——档案通道不该把 soul 主流程带崩。
  if (deps.personProfiler) {
    try {
      report.personProfile = await deps.personProfiler({
        store: store as PersonProfileStorePort,
        tenant: deps.tenant,
        now,
        maxPersons: deps.personProfileMaxPersons ?? personProfileMaxPerTick(cfg.maxUpdatedPerCycle),
        trigger: deps.trigger,
      });
    } catch (err) {
      deps.logger?.warn?.(`[soul-worker] person-profile failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // D5：每 tick 末组装一次卡，内容真变才追加 soul_snapshots（append-only、version 自增）。
  // 放在 commit 之后：卡读到的必须是本轮已落库的条目与红线，不能读到半途状态。
  try {
    const card = await assembleSoulCard({
      store,
      tenant: deps.tenant,
      ...(deps.readAgentProfile ? { readAgentProfile: deps.readAgentProfile } : {}),
      now,
      persist: true,
    });
    report.card = {
      version: card.version,
      hash: card.hash,
      chars: card.chars,
      dirty: card.dirty,
      seeded: card.seeded,
    };
  } catch (err) {
    report.cardSkipped = err instanceof Error ? err.message : String(err);
    deps.logger?.warn?.(`[soul-worker] card assembly failed (non-fatal): ${report.cardSkipped}`);
  }
  return report;
}