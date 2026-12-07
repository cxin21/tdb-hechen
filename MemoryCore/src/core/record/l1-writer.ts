/**
 * L1 Memory Writer: writes extracted memories to JSONL files.
 *
 * File naming: records/YYYY-MM-DD.jsonl (daily shards, all sessions merged).
 * Each record includes sessionKey for traceability.
 *
 * Write strategy:
 * - JSONL is the append-only persistent store (source of truth for backup/recovery).
 * - VectorStore (SQLite) is the primary retrieval engine.
 * - On update/merge, old records are deleted from VectorStore in real-time;
 *   JSONL is append-only and cleaned up periodically by memory-cleaner.
 *
 * Supports store (append), update, merge, and skip operations.
 *
 * v3: Aligned with Kenty's prompt output format — 3 memory types (persona/episodic/instruction),
 * numeric priority, scene_name, source_message_ids, metadata, timestamps.
 */

import crypto from "node:crypto";
import { patchSoulFromContent } from "../lifecycle/consolidation/content-soul.js";
import { DEFAULT_ISOLATION_ID, type CoreTenant, type IMemoryStore, type L1RecordRow } from "../store/types.js";
import { EPISODE_SPEAKER_PLATFORM } from "../soul/episode.js";
import { linkMemoryToPersons } from "../person/link.js";
import type { PersonHint } from "../person/types.js";
import { parseSourceMessageIds } from "../store/l1-column-coerce.js";
import { PERSON_ROLE_TOKENS, normalizePersonNameCandidate } from "./person-hints.js";
import { ensureL1FactVec } from "../store/capability-guard.js";
import type { EmbeddingService } from "../store/embedding.js";
import type { StorageAdapter } from "../storage/adapter.js";
import { StoragePaths } from "../storage/types.js";
import type { Logger } from "../types.js";
import {
  embeddingKeyFor,
  factChannelKeyFor,
  factRowOptionsOf,
  factRowsEnabled,
  supersessionEligibleForContent,
  supersessionEnabled,
  type WritePolicy,
} from "./write-policy.js";
import {
  factRowIdOf,
  factRowMetadata,
  isFactRowSupersedable,
  planFactRowsFromMetadata,
  type FactRowPlan,
} from "./fact-row.js";

// ============================
// Types
// ============================

/** L1 memory types: chat-mode legacy types + code/work-mode team memory types. */
export type MemoryType =
  | "persona"
  | "episodic"
  | "instruction"
  | "work_fact"
  | "work_task"
  | "work_method"
  | "work_artifact";

/** Metadata for episodic memories (activity time range) */
export interface EpisodicMetadata {
  activity_start_time?: string; // ISO 8601
  activity_end_time?: string; // ISO 8601
  /** P1-T7：重要度判定来源（'llm' | 'manual'）；人工判定由 /atomic/importance 写入。 */
  importance_source?: string;
  /** P1-T7：人工调整理由（追加语义——绝不改写 LLM 的 importance_reason，两代判定共存）。 */
  importance_manual_reason?: string;
}

/**
 * A persisted memory record in L1 JSONL files.
 *
 * v3 changes from v2:
 * - `importance: "high"|"medium"|"low"` → `priority: number` (0-100, -1 for strict global instructions)
 * - Added `scene_name`, `source_message_ids`, `metadata`, `timestamps`
 * - Removed `keywords` (will be rebuilt from content for search)
 * - MemoryType reduced from 4 to 3 (removed "preference", folded into "persona")
 */
export interface MemoryRecord {
  /** Unique ID for dedup updates */
  id: string;
  /** Memory content */
  content: string;
  /** Memory type: persona / episodic / instruction */
  type: MemoryType;
  /** Priority score: 0-100 (higher = more important), -1 = strict global instruction */
  priority: number;
  /** Scene name this memory belongs to */
  scene_name: string;
  /** Source message IDs that contributed to this memory */
  source_message_ids: string[];
  /** Type-specific metadata (e.g., activity_start_time for episodic) */
  metadata: EpisodicMetadata | Record<string, never>;
  /** Timestamp trail: all timestamps related to this memory (for merge history tracking) */
  timestamps: string[];
  /** Creation timestamp (ISO) */
  createdAt: string;
  /** Last update timestamp (ISO) */
  updatedAt: string;
  /** Monotonic version. New memories start at 1; update/merge increments by 1. */
  version?: number;
  /** Source session key (conversation channel identifier) */
  sessionKey: string;
  /** Source session ID (single conversation instance identifier) */
  sessionId: string;
  /** Optional task dimension for L0/L1 filtering. */
  taskId?: string;
  /**
   * Three-dim tenancy isolation (new in this branch).
   *
   * `userId` / `agentId` are mandatory for new writes once gateway-level
   * isolation enforcement is on, but kept optional on the type to avoid
   * breaking pre-isolation call sites and tests during rollout. The SQLite
   * upsert defaults them to '' if missing; the migration script backfills
   * existing rows with `__legacy__`.
   *
   * See `docs/l0l3-tenant-isolation-design.md`.
   */
  teamId?: string;
  userId?: string;
  agentId?: string;

  // ── 灵魂记忆字段（P2a，全部 optional；空闲则由提取/写入给默认）──
  /** 发生时刻（ISO）—— 时空性 */
  occurred_at?: string;
  /** 有效时段起（ISO）—— 持续性 */
  valid_start?: string;
  /** 有效时段止（ISO） */
  valid_end?: string;
  /** 观察 vs 推断 —— 信任边界（推断不冒充事实） */
  certainty?: "observed" | "inferred";
  /** @deprecated ADR-0025 C2（2026-11-04）：L1 source 列已删（零判定读点），写读两侧都不再填。 */
  source?: string;
  /** 情感色调 -1..1 */
  valence?: number;
  /** 情绪强度 0..1 */
  arousal?: number;
  /** 对核心价值的意义 0..1 */
  significance?: number;
  /** D-3：敏感性枚举（写入层 record 类型补齐）。 */
  sensitivity?: string;
  /**
   * P1-T7（worthiness）：LLM/人工 importance 1-10；undefined = 未评分（NULL 落库，永不降权——不伪造默认分）。
   * ADR-0025 C5：metadata.importance_source（llm/manual）保留 —— 它是 /atomic/update 人工改分的
   * 唯一防篡改痕迹；同批停写的 importance_reason 才是零读点的纯审计字段。
   */
  importance?: number | null;
}

/**
 * A memory as extracted by LLM (before dedup / persistence).
 * Matches the output format of Kenty's extraction prompt.
 */
export interface ExtractedMemory {
  content: string;
  type: MemoryType;
  priority: number;
  source_message_ids: string[];
  metadata: EpisodicMetadata | Record<string, never>;
  /** Scene name this memory was extracted in */
  scene_name: string;
  /** 发生时刻 / 持续时段 / 观察推断 / 情感（可选，来自提取） */
  occurred_at?: string;
  valid_start?: string;
  valid_end?: string;
  certainty?: "observed" | "inferred";
  /** @deprecated ADR-0025 C2：L1 source 列已删，提取侧不再透传。 */
  source?: string;
  valence?: number;
  arousal?: number;
  significance?: number;
  /** D-3：敏感性枚举（确定性门裁决后值）。 */
  sensitivity?: string;
  /** P1-T7（worthiness）：LLM 标注 importance 1-10（gate off 时缺省 = 未评分）。 */
  importance?: number;
}

export type DedupAction = "store" | "update" | "merge" | "skip" | "conflict";

/**
 * v3 batch dedup decision — one per new memory, aligned with Kenty's conflict detection prompt.
 *
 * Key changes:
 * - `targetId` → `target_ids` (array, supports multi-target merge/update)
 * - Added `merged_type`, `merged_priority`, `merged_timestamps` for cross-type merge
 */
export interface DedupDecision {
  /** Which new memory this decision is about */
  record_id: string;
  action: DedupAction;
  /** IDs of existing records to replace/remove (for update/merge) */
  target_ids: string[];
  /** Merged/updated content text (for update/merge) */
  merged_content?: string;
  /** Best type after merge (for update/merge, may differ from original) */
  merged_type?: MemoryType;
  /** Priority after merge (for update/merge) */
  merged_priority?: number;
  /** Union of all related timestamps (for update/merge) */
  merged_timestamps?: string[];
  /**
   * P3-T17（H1，拍板④）：dedup LLM 顺带抽取的归一化主题词（归组键）。
   * 零额外 LLM 成本——dedup 判定本就有全文上下文。extractor 在 writeMemory 前
   * attach 到源记忆 metadata.subject，供 consolidation subjectOfLlm 语义归组；
   * 缺省/空串 = 无（走词法兜底）。
   */
  subject?: string;
  /**
   * C1（灵魂记忆 spec §2.1）：dedup LLM 顺带标注的价值锚引用（label 列表）。
   * 零额外 LLM 成本（与 subject 同款顺风车）；parse 侧已按候选清单过滤幻觉 id，
   * 无命中为空/缺省 = 不标注（宁缺毋滥）。extractor 在 writeMemory 前 attach 到
   * 源记忆 metadata.coreRefs，召回排序/展示/遗忘三层消费（检索层不参与——红线）。
   */
  coreRefs?: string[];
  /**
   * 记忆图（G 设计§3）：向量/FTS 召回的 top-1 相似旧记忆（仅 store 决策带）。
   * LLM 判 store 不代表"无关联"——只代表"无需合并/更新"；关联仍应建 similar 边，
   * 让记忆成为网络而非孤点。applyDecisions 依此建边。
   */
  top_candidate?: { record_id: string; score: number };
}

const TAG = "[memory-tdai][l1-writer]";

// factRows 开但抽取侧没产出 factTriples 时只 warn 一次（否则每条记忆刷一行，日志洪泛）。
// 进程级开关，测试不受影响（测试要断言就自己开新进程或看日志）。
let FACT_ROWS_NO_TRIPLES_WARNED = false;

// ============================
// Core functions
// ============================

/**
 * 取代（update/merge）时的行级原话溯源合并：旧行 ∪ 新行。
 *
 * 顺序合同：旧行在前（按 target_ids 返回顺序）、新行在后，保序去重——读侧据此把
 * 证据按"历史→本次"排列。旧行列是 JSON 文本（可能 NULL/脏值），经
 * parseSourceMessageIds 兜底成 []（坏值绝不抛，否则一条脏行能阻断整次写入）。
 */
function unionSourceMessageIds(rows: L1RecordRow[], incoming: string[] | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (ids: string[] | undefined): void => {
    for (const id of ids ?? []) {
      if (typeof id !== "string" || id === "" || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
  };
  for (const row of rows) push(parseSourceMessageIds(row.source_message_ids));
  push(incoming);
  return out;
}

/**
 * 取代时的敏感度继承（sensitivity 是注入门，只升不降）：
 *  - 新值明确给出具体类（非空、非 'none'）→ 用新值（含升级：unclassified/health → finance）；
 *  - 否则（本次未判定 / 缺省 none）→ 继承旧行最严值：unclassified（fail-closed，一律拦）
 *    优先，其次任一具体类。没有旧值可继承时原样返回（调用方随后落 none 缺省）。
 *
 * 为什么不区分"显式 none"：提取侧缺省即 none（SOUL_FIELD_DEFAULTS），与"主动判定不敏感"
 * 不可区分；把不可区分的输入当降级用 = 敏感记忆可被任意整行重写洗白（宁可多拦）。
 */
function inheritSensitivity(rows: L1RecordRow[], incoming: string | undefined): string | undefined {
  const declared = typeof incoming === "string" ? incoming.trim() : "";
  if (declared !== "" && declared.toLowerCase() !== "none") return incoming;
  const oldValues = rows
    .map((row) => (typeof row.sensitivity === "string" ? row.sensitivity.trim() : ""))
    .filter((v) => v !== "" && v.toLowerCase() !== "none");
  if (oldValues.length === 0) return incoming;
  const unclassified = oldValues.find((v) => v.toLowerCase() === "unclassified");
  return unclassified ?? oldValues[0];
}

/**
 * Generate a unique memory ID.
 */
export function generateMemoryId(): string {
  return `m_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
}

/**
 * 内容归一：去空白、去标点符号、小写——只用来算去重键，不改变落库正文。
 * R23-2：数字之间的小数点先护住再一起换回，否则 \u300c版本 13.5\u300d与\u300c版本 135\u300d会算出同一个 id（0.5 与 05 同理）。
 */
/**
 * ADR-0034：事实行的注入文本 = 情境叙事（metadata.narrative），缺失时回落到 record.content。
 *
 * 为什么是叙事而不是原子断言：检索单位仍是事实（metadata.fact_phrase 做索引，命中精度不变），
 * 但注入单位必须是「一件事」——一段两小时的排障被切成十条孤立断言后，每条都成立，
 * 却没有一条能回答「那天为什么改」。叙事正是把起因/判断/动作/结果装回一个单位。
 * 缺失时逐位回落旧行为（零行为变化），保证未升级的抽取产出不受影响。
 */
function factRowParentText(record: MemoryRecord): string {
  const raw = (record.metadata as Record<string, unknown> | undefined)?.narrative;
  if (typeof raw !== "string") return record.content;
  const text = raw.trim();
  return text === "" ? record.content : text;
}

function normalizeForId(content: string): string {
  const guarded = content.replace(/(?<=\d)[.\uff0e](?=\d)/gu, "\u0001");
  // A3 Round24：只去空白与标点，**保留符号**（\p{S}）。旧写法连 ≥ ≤ ± × 一起删掉，于是
  // 「预算以≥100万为上限」与「预算以100万为上限」算出同一个内容键，后者把前者覆盖掉（语义反了）。
  // 一次性影响：正文里带符号的既有行仍用旧 id，不重写；同一句再被抽取一次会算出新 id（可能多一行），
  // 交给 l1-dedup 与 scripts/merge-legacy-l1-duplicates.mjs 收口。
  return guarded.replace(/[\s\p{P}]+/gu, "").toLowerCase().replace(/\u0001/gu, ".");
}

/**
 * 确定性记忆 ID（A3 Round7 CP1）：同一租户内「同一条事实」重复写入必须落到同一行，
 * 而不是靠 `ON CONFLICT(record_id)` 去拦一个每次都不一样的随机 id。
 *
 * 键 = 租户三元组 + 归一化正文。这样重跑抽取、同毫秒两条同内容、跨会话复述同一句话，
 * 都会走 upsert（合并 / 覆盖），不会再各留一行。正文变了就是另一条事实，id 也随之改变。
 * 局限：只按字面归一，不做语义判重——换一种说法「同一事实」仍要靠 l1-dedup 的向量/LLM 路径。
 */
export function contentMemoryId(
  content: string,
  tenant?: { teamId?: string; userId?: string; agentId?: string },
): string {
  const key = [
    tenant?.teamId ?? "",
    tenant?.userId ?? "",
    tenant?.agentId ?? "",
    normalizeForId(content),
  ].join("\u0000");
  return `m_${crypto.createHash("sha1").update(key).digest("hex").slice(0, 24)}`;
}

/**
 * Write a memory record according to the dedup decision.
 *
 * - store: append new record
 * - update: remove target records + append updated record
 * - merge: remove target records + append merged record
 * - skip: do nothing
 *
 * v3: supports multi-target removal for update/merge.
 * v3.1: optional VectorStore + EmbeddingService for dual-write (JSONL + vector).
 */
export async function writeMemory(params: {
  memory: ExtractedMemory;
  decision: DedupDecision;
  baseDir: string;
  sessionKey: string;
  sessionId?: string;
  taskId?: string;
  /** Tenancy isolation propagated into MemoryRecord and downstream store. */
  teamId?: string;
  userId?: string;
  agentId?: string;
  logger?: Logger;
  /** Optional vector store for dual-write (JSONL + vector DB) */
  vectorStore?: IMemoryStore;
  /** Optional embedding service (required when vectorStore is provided) */
  embeddingService?: EmbeddingService;
  /** StorageAdapter for file operations (COS/local). Falls back to fs when absent. */
  storage?: StorageAdapter;
  /**
   * #134 写面策略（W1 事实键 / W2 写时 supersession）。缺省/全关 → 逐位现状
   * （键=内容；update/merge 旧行归档）。由 pipeline-factory 从 cfg.write 透传。
   */
  writePolicy?: WritePolicy;
}): Promise<MemoryRecord | null> {
  const { memory, decision, baseDir, sessionKey, sessionId, taskId, teamId, userId, agentId, logger, vectorStore, embeddingService, storage, writePolicy } = params;

  if (decision.action === "skip") {
    logger?.debug?.(`${TAG} Skipping memory: ${memory.content.slice(0, 50)}...`);
    return null;
  }

  const now = new Date().toISOString();

  // update/merge 是"取代"语义：旧行即将归档/失效，新行必须接手它的血统（行级原话溯源）
  // 与不可降级属性（sensitivity 注入门）。版本号与合并用同一批行，只读一次。
  let existingRows: L1RecordRow[] = [];
  let nextVersion = 0;
  if ((decision.action === "update" || decision.action === "merge") && decision.target_ids.length > 0 && vectorStore) {
    try {
      existingRows = await vectorStore.queryL1Records({ recordIds: decision.target_ids });
      const maxVersion = existingRows.reduce((max, row) => Math.max(max, row.version ?? 0), 0);
      nextVersion = maxVersion + 1;
    } catch (err) {
      logger?.warn?.(`${TAG} Failed to read existing memory version, defaulting to v0: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Determine final content, type, priority based on action
  let finalContent: string;
  let finalType: MemoryType;
  let finalPriority: number;
  let finalTimestamps: string[];

  if (decision.action === "merge" || decision.action === "update") {
    finalContent = decision.merged_content ?? memory.content;
    finalType = decision.merged_type ?? memory.type;
    finalPriority = decision.merged_priority ?? memory.priority;
    finalTimestamps = decision.merged_timestamps ?? [now];
  } else {
    // store
    finalContent = memory.content;
    finalType = memory.type;
    finalPriority = memory.priority;
    finalTimestamps = [now];
  }

  // 内容幂等键：store 一律用它（同内容重复写入落到同一行）。
  const derivedId = contentMemoryId(finalContent, { teamId, userId, agentId });
  // A3 Round19 CP1：抽取侧给每条记忆都塞了内容派生 id（l1-extractor.ts:562），
  // 而旧逻辑 decision.record_id 优先 → update/merge 会拿这个「新内容 id」当旧行 id，
  // 在 INSERT OR REPLACE 下把被取代的那行原地覆盖（created_time 归零、历史丢失）。
  // 抽取侧占位有两种：原文内容键（update 未改正文）与 merged 后内容键（改过正文），
  // 两个都不指向既有行，命中任一都必须另铸随机 id。
  const placeholderId = contentMemoryId(memory.content, { teamId, userId, agentId });
  // store 保留显式 record_id（老调用方按它命名新行）；只有它恰好是本轮抽取侧占位时才回落到内容键。
  // A3 Round21 CP2：曾经试过「update/merge 只要新内容键不撞 target 就复用内容键」，
  // 想顺手消掉「合并后的同一句事实各留一行」。r73-a3b 反例证明它会**丢活性**：
  // 被取代那一行仍占着内容键且 valid_end 非空，后续同内容写入 upsert 到它上面
  // 被 COALESCE(NULLIF(excluded.valid_end,''),valid_end) 钉死，两条都失效、活性集归零。
  // 因此这里退回「update/merge 一律另铸随机 id」：宁可留重复（已知 P1），不许丢历史。
  const id =
    decision.record_id && decision.record_id !== placeholderId
      ? decision.record_id
      : decision.action === "store"
        ? derivedId
        : generateMemoryId();
  const record: MemoryRecord = {
    // store = 新事实：id 由内容派生，同内容重复写入落到同一行（upsert 合并）。
    // update/merge 是「取代旧行」，id 必须新（否则会覆盖掉被取代的那行），仍用随机 id。
    id,
    content: finalContent,
    type: finalType,
    priority: finalPriority,
    scene_name: memory.scene_name,
    source_message_ids: memory.source_message_ids,
    metadata: memory.metadata,
    timestamps: finalTimestamps,
    createdAt: now,
    updatedAt: now,
    version: nextVersion,
    sessionKey,
    sessionId: sessionId || DEFAULT_ISOLATION_ID,
    taskId,
    teamId,
    // Tenancy isolation — propagated end-to-end so SQLite / TCVDB upsert
    // can persist the row's owner. Empty strings preserve pre-isolation
    // behaviour for callers that haven't been updated yet.
    userId: userId || DEFAULT_ISOLATION_ID,
    agentId: agentId || DEFAULT_ISOLATION_ID,
    // 灵魂记忆字段：捕获进权威 JSONL（observed 缺省，守住"推断不冒充事实"）
    occurred_at: memory.occurred_at,
    valid_start: memory.valid_start,
    valid_end: memory.valid_end,
    certainty: memory.certainty ?? "observed",
    // ADR-0025 C2：source 列已删（零判定读点，凭据由 source_message_ids + memory_audit 承担）——不再写。
    valence: memory.valence,
    arousal: memory.arousal,
    significance: memory.significance,
    // D-3（2026-09-21）：敏感性随记录透传至 soulBindValues（store 按 SOUL_COL_NAMES 单源取键）
    sensitivity: memory.sensitivity,
    // P1-T7（worthiness）：importance 透传（undefined → soulBindValues 落 NULL = 未评分；
    // 刻意不进下方 P0 合标块——spec §6"不伪造默认分"，没评过分 ≠ 低分，永不降权）
    importance: memory.importance,
  };

  // 缺陷 B（task-2）：取代新行接手旧行血统。旧行已在归档/失效分支处置，但它的原话证据与
  // 敏感度不会自己出现在本次抽取结果里——不合并即静默丢失（"溯源只增不减"契约）。
  // 位置在 D-3 缺省合标**之前**：合并结果才是本次要落库的"意图"。
  if (existingRows.length > 0 && (decision.action === "update" || decision.action === "merge")) {
    record.source_message_ids = unionSourceMessageIds(existingRows, record.source_message_ids);
    const inheritedSensitivity = inheritSensitivity(existingRows, record.sensitivity);
    if (inheritedSensitivity) record.sensitivity = inheritedSensitivity;
  }

  // 数据可靠性兜底（确定性规则，零 LLM）：模型没吐时从 content 抽时间锚/情感/重要性，只填空字段。
  // 放在写入唯一 choke point，保证每条都兜底——不依赖管道路由/异步/LLM 稳定性。
  const soulPatch = patchSoulFromContent(record.content ?? "", record);
  if (soulPatch.occurred_at) record.occurred_at = soulPatch.occurred_at;
  if (soulPatch.valence != null) record.valence = soulPatch.valence;
  if (soulPatch.arousal != null) record.arousal = soulPatch.arousal;
  if (soulPatch.significance != null) record.significance = soulPatch.significance;

  // D-3：敏感缺省合标（undefined→none，防 update/merge 路径旁路产生 NULL）
  if (!record.sensitivity) record.sensitivity = "none";
  // P0 · soul 字段 100% 合标（设计 §7 要求每条必填）：无显式时间→取提取时刻；
  // 情感/重要度缺→中性默认。放在写入唯一 choke point，保证满列。
  if (!record.occurred_at) record.occurred_at = record.createdAt || new Date().toISOString();
  if (!record.certainty) record.certainty = "observed";
  // ADR-0025 C2：源标记不再合成默认值（列已删）。
  if (record.valence == null) record.valence = 0;
  if (record.arousal == null) record.arousal = 0;
  if (record.significance == null) record.significance = 0.5;

  // ── 人物挂接（人格系统 v3 阶段 1 / §3-B2）：抽取之后、落库之前 ──
  // 放在这里是因为它是 L1 的唯一 choke point：整行与事实行两条落库路径都从 record.metadata
  // 出发（事实行 `...record.metadata` 自动继承 persons），不会出现「事实行忘了挂人」。
  // 线索只来自 metadata —— 写侧没有第二来源：personRefs 在 src 内无生产者，只被读侧消费。
  // 失败一律 fail-open：宁可这条记忆不挂人，也不能因为挂人失败丢掉记忆。
  const linkedPersonCount = await attachPersons(record, {
    tenant: {
      teamId: record.teamId || DEFAULT_ISOLATION_ID,
      userId: record.userId || DEFAULT_ISOLATION_ID,
      agentId: record.agentId || DEFAULT_ISOLATION_ID,
    },
    store: vectorStore,
    logger,
  });
  if (linkedPersonCount > 0) {
    logger?.debug?.(`${TAG} [persons] ${record.id} → ${linkedPersonCount} person(s)`);
  }

  // #146（W2b 事实级双时态，方案 A）：memory.write.factRows.enabled 且本记忆抽出了可用三元组时，
  // 一条事实一行（content = 单条事实陈述，metadata 带 subject/predicate/cardinality/fact_key）。
  // 无可用三元组 → hasFacts=false → 逐位现状（一个记忆一行，零行为变化）。
  const factPlan: FactRowPlan = factRowsEnabled(writePolicy)
    ? planFactRowsFromMetadata(
        memory.metadata && typeof memory.metadata === "object"
          ? (memory.metadata as Record<string, unknown>)
          : undefined,
        factRowOptionsOf(writePolicy),
      )
    : { rows: [], dropped: 0, hasFacts: false };
  const factRowsActive = factPlan.hasFacts;
  // 开关开了却拿不到三元组 → 每条记忆静默退回整行，等于白开。抽一次 warn 指路
  // （事实行只吃 metadata.factTriples；它由 extraction.factKey.includeTriples 控制）。
  if (factRowsEnabled(writePolicy) && !factRowsActive && !FACT_ROWS_NO_TRIPLES_WARNED) {
    FACT_ROWS_NO_TRIPLES_WARNED = true;
    logger?.warn?.(
      "[W2b-fact-rows] memory.write.factRows.enabled=true 但本记忆无可用 factTriples（检查 extraction.factKey.includeTriples）——退回整行粒度",
    );
  }

  const shardDate = formatLocalDate(new Date());
  const recordKey = StoragePaths.record(shardDate);

  // Helper: append a JSONL line
  // - standalone (no storage): write to local fs
  // - service (storage provided): write via StorageAdapter, no fs fallback
  //
  // Guard log (CR-2 fix, 2026-05-19): if storage is absent, emit a warn so any
  // missed wiring (e.g. caller forgot to pass storage in service mode) is
  // immediately visible instead of silently writing to ephemeral pod fs.
  // In standalone mode this warn is benign — the gateway auto-wires a
  // LocalStorageBackend at startup (server.ts:199-203), so storage should
  // normally be defined. Seeing this warn = caller forgot to pass it.
  const appendRecord = async (line: string) => {
    if (storage) {
      await storage.appendFile(recordKey, line);
    } else {
      logger?.warn?.(
        `${TAG} [CR-2 guard] writeMemory called without storage adapter; ` +
        `falling back to local fs at ${baseDir}/records/${shardDate}.jsonl. ` +
        `In service mode this means JSONL is written to ephemeral pod fs and ` +
        `will be lost on restart. Caller must pass 'storage' to writeMemory.`,
      );
      const fs = await import("node:fs/promises");
      const path = await import("node:path");
      const recordsDir = path.default.join(baseDir, "records");
      await fs.default.mkdir(recordsDir, { recursive: true });
      await fs.default.appendFile(path.default.join(recordsDir, `${shardDate}.jsonl`), line, "utf-8");
    }
  };

  // #146：事实级粒度下整行失效/归档一律跳过——旧事实行的处置由下方 fact_key 精确定位，
  // 否则同 turn 的兄弟事实会跟着退出检索面（正是本票要消除的爆炸半径）。
  if (!factRowsActive && (decision.action === "update" || decision.action === "merge") && decision.target_ids.length > 0) {
    // 审计修复 B3：update/merge 的旧目标记忆从"硬删"改为"归档软删"（归档优先于删除红线）。
    // 原实现在向量库硬删 target，但 applyDecisions 随后建的 evolve/similar 边仍指向它们
    // → 孤儿边、证据链断裂。归档保留整行（l1_archive），getL1ByIdsWithArchive 可回溯；
    // 同时 archiveL1 会级联清掉向量/FTS——归档的旧证据不再进入检索面，不污染召回。
    // 检索准确性不受影响（旧内容不再可召回），而演进链/证据链仍可从归档解析。
    /** #136：多值/模态内容命中的旧行——保持有效且不归档（additive），但保留 target_ids 供建边。 */
    let keptAlive: Set<string> | null = null;
    if (vectorStore && supersessionEnabled(writePolicy)) {
      // W2（#134，config 门控）：旧行只标记 valid_end（不归档、不删除）——双时态版本治理
      // 的写时落点（dedup 的 update/merge 即「同实体同属性新值」的生产识别点）。
      // store 未实现 invalidateL1（可选方法）→ loud warn 并退回归档路径（零删除底线不变）。
      // #136 属性契约（决策 #136-1）：多值/模态内容不失效——新事实是 additive，旧行保持有效。
      // 既不走 invalidateL1（否则整行 valid_end 会连带删掉同行的其它事实），也不落入下方
      // archive 分支（归档同样让旧行退出检索面）。两行并存由读侧软失效/融合分决定新旧。
      // 注意：这里**不改** decision.target_ids——l1-extractor 之后还要用它建 evolve/similar
      // 记忆图边；只需在归档分支跳过这些行（见下方 keptAlive 过滤）。
      if (!supersessionEligibleForContent(record.content, writePolicy)) {
        keptAlive = new Set(decision.target_ids);
        logger?.debug?.(
          `${TAG} [W2-cardinality] multi-valued content — keeping ${decision.target_ids.length} target(s) valid (additive write, no supersession)`,
        );
      }
      const superseded: string[] = [];
      if (!keptAlive && decision.target_ids.length > 0 && typeof vectorStore.invalidateL1 === "function") {
        const validEndIso = new Date().toISOString();
        try {
          for (const tid of decision.target_ids) {
            const ok = await vectorStore.invalidateL1(tid, validEndIso);
            if (ok) superseded.push(tid);
          }
          // 新行补双时态起点（valid_start 缺省 = 发生时刻 → createdAt 兜底）：两端齐。
          if (!record.valid_start) record.valid_start = record.occurred_at || record.createdAt;
          logger?.debug?.(
            `${TAG} [W2-supersession] marked ${superseded.length}/${decision.target_ids.length} target(s) superseded (valid_end=${validEndIso}); history preserved`,
          );
        } catch (err) {
          logger?.warn?.(
            `${TAG} [W2-supersession] invalidateL1 failed for ${decision.action}: ${err instanceof Error ? err.message : String(err)} — falling back to archive path`,
          );
        }
      } else if (!keptAlive && decision.target_ids.length > 0) {
        // 只有「本来要失效、但后端没实现该方法」才是真能力缺失。多值（keptAlive）与空目标
        // 是**设计上不失效**，此前被同一个 else 罩住，日志把二者读成"后端缺能力"——
        // 排查"这条为什么没失效"时会被假警报带偏（B2 可观测性补口）。
        logger?.warn?.(`${TAG} [W2-supersession] store lacks invalidateL1 — falling back to archive path (no hard delete)`);
      }
      if (superseded.length > 0) {
        decision.target_ids = decision.target_ids.filter((tid) => !superseded.includes(tid));
      }
    }
    const archivableIds = decision.target_ids.filter((tid) => !keptAlive?.has(tid));
    if (vectorStore && archivableIds.length > 0) {
      try {
        let archived = 0;
        for (const tid of archivableIds) {
          const ok = await vectorStore.archiveL1?.(tid, `dedup-${decision.action}`);
          if (ok) archived++;
        }
        // 兜底（F7 收官，T2 后仅防御保留）：store 不支持 archive（可选方法 feature-detect
        // 落空的旧后端）时回退硬删，保住"旧证据不进检索面"。T2 起两大在册后端（sqlite 原生、
        // tcvdb 伴生 SQLite 模式）的 archiveL1 均必然成功——本分支在在册后端上 unreachable，
        // 触达即说明接线/后端能力异常，loud warn 登记而不是静默硬删。
        if (archived < archivableIds.length) {
          const rest = archivableIds.slice(archived);
          logger?.warn?.(
            `${TAG} [F7-defensive] archiveL1 archived ${archived}/${archivableIds.length} — falling back to HARD DELETE for ${rest.length} record(s). ` +
            `Unreachable on in-registry backends (sqlite native / tcvdb companion-sqlite since T2); if you see this, the backend lacks archive support or archive is failing.`,
          );
          const deleteFilter = teamId || userId || agentId || sessionId
            ? { teamId, userId, agentId, sessionId: sessionId || undefined, sessionKey }
            : undefined;
          if (deleteFilter) await vectorStore.deleteL1Batch(rest, deleteFilter);
          else await vectorStore.deleteL1Batch(rest);
          logger?.debug?.(`${TAG} VectorStore: archived ${archived}, hard-deleted ${rest.length} target record(s) for ${decision.action}`);
        } else {
          logger?.debug?.(`${TAG} VectorStore: archived ${archived} target record(s) for ${decision.action} (evidence preserved in l1_archive)`);
        }
      } catch (err) {
        logger?.warn?.(
          `${TAG} VectorStore archive/delete failed for ${decision.action}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    logger?.debug?.(`${TAG} ${decision.action} memory: supersede/archive targets [${decision.target_ids.join(",")}] → ${record.id}: ${finalContent.slice(0, 80)}...`);
  }

  // === 单条记录落库（JSONL append + 向量双写）===
  // #146：抽成闭包，事实级粒度下逐条事实行调用——每条事实行都是独立 JSONL 行与独立向量，
  // 不再共用父行的向量落点。参数名遮蔽外层 record/memory 是刻意为之：让既有双写代码逐位复用。
  // L1-OUTAGE-20261015 breadcrumb：JSONL append 与其后的 vec 双写之间曾发生 43min
  // 静默悬挂——start/end INFO 夹逼 + DONE 尾标，把任何悬挂定罪到具体 await。
  const persistOne = async (rec: MemoryRecord, md: { metadata?: unknown }) => {
  const record = rec;
  const memory = md;
  logger?.info?.(`${TAG} jsonl-append start id=${record.id} key=${recordKey}`);
  try {
    await appendRecord(JSON.stringify(record) + "\n");
  } catch (err) {
    logger?.warn?.(`${TAG} JSONL append failed (non-fatal, VDB write continues): ${err instanceof Error ? err.message : String(err)}`);
  }

  // === Vector Store dual-write ===
  if (vectorStore) {
    try {
      logger?.info?.(
        `${TAG} [vec-dual-write] START id=${record.id}, contentLen=${record.content.length}, ` +
        `content="${record.content.slice(0, 80)}..."`,
      );

      let embedding: Float32Array | undefined;

      if (embeddingService) {
        try {
          // W1（#134，config 门控）：embedding 键 = 内容 + 事实短语拼接
          // （生产事实来源 = dedup LLM 顺带抽取的 metadata.subject，零额外 LLM 成本）。
          // 缺省关（#149 LME90 A vs B 实测 −2.2pp）——「关了有观测」：本行恒打 factKey 档位
          // 与键是否被改写，开启后可从日志直接读出取数口径，无需再改代码。
          const embeddingKeyText = embeddingKeyFor(record.content, memory, writePolicy);
          const factKeyOn = writePolicy?.factKey?.enabled === true;
          embedding = await embeddingService.embed(embeddingKeyText);
          logger?.info?.(
            `${TAG} [vec-dual-write] Embedding OK: dims=${embedding.length}, ` +
            `norm=${Math.sqrt(Array.from(embedding).reduce((s, v) => s + v * v, 0)).toFixed(4)}, ` +
            `factKey=${factKeyOn ? "on" : "off"}, keyMode=${embeddingKeyText === record.content ? "content" : "content+facts"}`,
          );
        } catch (embedErr) {
          // Embedding failed — pass undefined to upsert() which writes
          // metadata + FTS only, skipping the vec0 table.
          logger?.warn(
            `${TAG} [vec-dual-write] Embedding FAILED for id=${record.id}, ` +
            `will write metadata only: ${embedErr instanceof Error ? embedErr.message : String(embedErr)}`,
          );
        }
      }

      const upsertOk = await vectorStore.upsertL1(record, embedding);
      logger?.info?.(`${TAG} [vec-dual-write] DONE upsert result=${upsertOk} id=${record.id}`);

      // #137（W1 双通道）：事实键**平行通道**——原文主索引刚写完（embedding 键逐位=原文），
      // 再把事实短语单独 embed 成一条向量写进 store 的独立向量表。三条红线：
      //  ① 主写入已成功才开始（不因通道失败回滚/丢记录）；
      //  ② 能力位守卫（#152 ①）：store 未声明 l1FactVec=true（tcvdb 等服务端 embedding 后端）
      //     → 跳过并 WARN 一次，不再静默吞掉（旧实现是 typeof 方法探测，缺方法即无声 skip）；
      //  ③ 失败只 warn（非致命）：单条事实通道缺失 = 该记忆少一条召回路径，不影响准确写入。
      // 能力位是唯一判据；这里的 bind 只是把方法签名收窄成必存在（TS 无法从能力位推断类型）。
      const upsertFactVector = vectorStore.upsertL1FactVector?.bind(vectorStore);
      if (embeddingService && ensureL1FactVec(vectorStore, logger) && upsertFactVector) {
        const factKeyText = factChannelKeyFor(record, memory, writePolicy);
        if (factKeyText) {
          try {
            const factVector = await embeddingService.embed(factKeyText);
            if (factVector && factVector.length > 0) {
              const factOk = await upsertFactVector(record.id, factVector, record.updatedAt);
              logger?.info?.(
                `${TAG} [vec-dual-write] fact-channel ${factOk ? "DONE" : "SKIPPED"} id=${record.id} keyLen=${factKeyText.length}`,
              );
            }
          } catch (factErr) {
            logger?.warn?.(
              `${TAG} [vec-dual-write] fact-channel FAILED (non-fatal, record kept) id=${record.id}: ` +
              `${factErr instanceof Error ? factErr.message : String(factErr)}`,
            );
          }
        }
      }
    } catch (err) {
      // Vector write failure should NOT block the main JSONL write
      logger?.warn?.(
        `${TAG} [vec-dual-write] FAILED (JSONL already written) id=${record.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  } else {
    logger?.debug?.(
      `${TAG} [vec-dual-write] SKIPPED id=${record.id}: vectorStore=${!!vectorStore}`,
    );
  }
  logger?.info?.(`${TAG} Stored memory ${record.id}: ${record.content.slice(0, 80)}...`);
  return record;
  };

  if (factRowsActive) {
    // #146 写时失效（本票核心）：先按 fact_key 精确定位同（实体,属性）的旧事实行标 valid_end，
    // 再落新行——顺序保证 valid_start 可能早于 now 的新行不会被自己刚写的失效命中。
    // 失效范围 = 隔离三元组（team/user/agent），刻意不按 session 收窄：属性更新必须能跨会话生效。
    // 只有单值属性（cardinality=single）参与失效；多值 additive 永不失效（#136 契约）。
    // 失效时刻 = **新事实的有效起点**（valid_start → occurred_at → 写时刻），不是写时刻。
    // 为什么不用 now：读侧 soft 效期只在「有效期内 + 存在取代它的更新行」时才硬丢旧值，
    // 「取代」的判据是 candidate.valid_start >= item.valid_end。若把 valid_end 写成 now
    // （晚于新行 valid_start），旧行永远判不出「被取代」，问当下的硬丢就全落空（#146 验收②）。
    // 用新事实起点还让区间本身正确：柏林 [3-02, 4-11) → 慕尼黑 [4-11, ∞)。
    // 乱序写入（新值发生时刻早于旧行 valid_start）会产生倒置区间，读侧按 expired 处理——
    // 这正是「该行已被更晚写入的事实取代」的期望结果，不额外设防。
    const validEndIso = record.valid_start || record.occurred_at || new Date().toISOString();
    // 事实级粒度下父行不落库，但调用方仍拿返回记录：把有效起点补上一处，避免消费方读到
    // valid_start: undefined（非事实行分支在 dedup 段补，这里补不到那条路面）。
    if (!record.valid_start) record.valid_start = validEndIso;
    let supersededCount = 0;
    if (vectorStore && typeof vectorStore.invalidateL1ByFactKey === "function") {
      // 隔离 scope 必须与**落库行实际带的值**一致，不能用 writeMemory 的原始入参：
      // 三个隔离参数都可缺（pipeline 可能整组不传），undefined 会被 buildIsolationWhere
      // 直接跳过 → filter 变实例级，按 fact_key 跨租户写 valid_end。落库行恒兜
      // DEFAULT_ISOLATION_ID（见上方 record 构造与 sqlite 绑定），这里同口径。
      const scope = {
        teamId: record.teamId || DEFAULT_ISOLATION_ID,
        userId: record.userId || DEFAULT_ISOLATION_ID,
        agentId: record.agentId || DEFAULT_ISOLATION_ID,
      };
      for (const row of factPlan.rows) {
        if (!isFactRowSupersedable(row)) continue;
        try {
          supersededCount += await vectorStore.invalidateL1ByFactKey(scope, row.factKey, validEndIso);
        } catch (err) {
          logger?.warn?.(
            `${TAG} [W2b-fact-rows] invalidateL1ByFactKey failed for key=${row.factKey}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    } else if (vectorStore) {
      // 不回落整行失效/归档：那正是本票要消除的爆炸半径；宁可少失效（可观测 loud warn）。
      logger?.warn?.(
        `${TAG} [W2b-fact-rows] store lacks invalidateL1ByFactKey — fact-level supersession skipped (no whole-row fallback)`,
      );
    }
    logger?.debug?.(
      `${TAG} [W2b-fact-rows] memory ${record.id} → ${factPlan.rows.length} fact row(s); superseded ${supersededCount} prior row(s); dropped ${factPlan.dropped} same-key duplicate(s)`,
    );
    for (let i = 0; i < factPlan.rows.length; i++) {
      const row = factPlan.rows[i];
      const rowValidStart = record.valid_start || record.occurred_at || record.createdAt;
      // ⚠ 关键设计（可用的前提）：行 content 存**父 turn 原文**（ADR-0034 起优先用情境叙事），不存单条事实短语。
      // 理由（第一性原理）：召回打分/BM25/注入的语义单位都是 turn，而效期失效的单位是
      // (实体,属性)。把 content 换成短语，等于把检索单位偷偷变成片段：同一 turn 的 n 条
      // 事实各占一个 k 槽（槽位通胀）且丢掉说话人/时间语境（实测 turnCov@5 78.4→68.0、
      // 偏好桶 0.93→0.56）。因此这里让「存储按事实、检索与呈现按 turn」：
      // content=父 turn 原文 ⇒ 向量/BM25 与整行基线逐位同分（零检索漂移），
      // 事实短语落 metadata.fact_phrase，读侧按 fact_of 折叠回 turn、按行效期判新旧。
      const rowRecord: MemoryRecord = {
        ...record,
        id: factRowIdOf(record.id, i),
        content: factRowParentText(record),
        valid_start: rowValidStart,
        metadata: {
          ...(record.metadata ?? {}),
          ...factRowMetadata(row, { parentId: record.id, index: i, validStart: rowValidStart }),
        },
      };
      await persistOne(rowRecord, { metadata: rowRecord.metadata });
    }
  } else {
    await persistOne(record, memory);
  }

  return record;
}

// ============================
// Helpers
// ============================

/**
 * 从 metadata 里的一条人线索构造 PersonHint；非法/角色标记返回 null。
 * 角色词表与抽取侧共用 `person-hints.ts`（单一写者）——原本这里只认 8 个英文词，
 * 抽取侧会把「用户/助手/对方」这些中文角色词也挡掉。
 */
function personHintFromRaw(raw: unknown): PersonHint | null {
  const pick = (...values: unknown[]): string => {
    for (const v of values) {
      if (typeof v === "string" && v.trim() !== "") return v.trim();
    }
    return "";
  };
  if (typeof raw === "string") {
    const name = normalizePersonNameCandidate(raw);
    if (!name) return null;
    return { displayName: name };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const displayName = pick(obj.displayName, obj.display_name, obj.name, obj.nickname);
  // 只认明确的平台身份字段：裸 `id` 可能是一条记录 id，拿它当 platform_id 会造出假的人。
  const platformId = pick(obj.platformId, obj.platform_id, obj.uid, obj.unionid);
  const platform = pick(obj.platform, obj.channel);
  if (displayName === "" && platformId === "") return null;
  if (displayName !== "" && platformId === "" && PERSON_ROLE_TOKENS.has(displayName.toLowerCase())) return null;
  return {
    displayName: displayName === "" ? undefined : displayName,
    platformId: platformId === "" ? null : platformId,
    platform,
  };
}

/** 一条线索可以是单值或数组；非法项逐个丢弃（一条坏线索不该污染整组）。 */
function personHintsFromRaw(raw: unknown): PersonHint[] {
  const list = Array.isArray(raw) ? raw : [raw];
  const out: PersonHint[] = [];
  for (const item of list) {
    const hint = personHintFromRaw(item);
    if (hint) out.push(hint);
  }
  return out;
}

/**
 * 把 metadata 里已有的人线索解析成 `metadata.persons`（§3-B2）。
 *
 * 线索来源（优先级从强到弱，全部来自抽取结果，不做文本推断）：
 *   participants（在场者）/ speaker（说话人）/ mentioned ?? personRefs（被提到的人）。
 *
 * 三条不写的规则：
 *   ① store 没有 soul_person 能力（主键落不了库）→ 不写。写一串查不到人的 key
 *      比不写更糟：读侧会把它们当成有效归属。
 *   ② 解析不出任何有效人 → 不写该键（否则每行都多一个 `persons: []` 的噪声键）。
 *   ③ 解析抛错 → 不写（fail-open）。
 */
async function attachPersons(
  record: MemoryRecord,
  ctx: { tenant: CoreTenant; store?: IMemoryStore; logger?: Logger },
): Promise<number> {
  if (!ctx.store || typeof ctx.store.upsertSoulPerson !== "function") return 0;
  const bag =
    record.metadata && typeof record.metadata === "object"
      ? (record.metadata as Record<string, unknown>)
      : ({} as Record<string, unknown>);

  const participants = personHintsFromRaw(bag.participants);
  const speakerHints = personHintsFromRaw(bag.speaker);
  // §17：抽取侧校验过的说话人名字（`speaker_name`）。它是「谁在说话」的文本证据，
  // 与下一段的 authorUserId（谁的身份）是同一个人，合成一条线索才能既建出人又带上名字。
  const speakerNameRaw = normalizePersonNameCandidate(bag.speaker_name) ?? "";
  if (speakerHints.length === 0 && speakerNameRaw !== "") speakerHints.push({ displayName: speakerNameRaw });
  // personRefs 是历史写侧留下的「提到了谁」，本阶段没有生产者，只在没有显式 mentioned 时兜底。
  const mentioned = personHintsFromRaw(bag.mentioned ?? bag.personRefs ?? bag.person_refs);
  // P2-G：说话人身份兜底。抽取提示词不保证吐 participants/speaker（实测新记忆 metadata 里
  // 三个线索键全为空 → 挂人恒 0）。但每条记忆本身就带真实身份列（user_id / agent_id）：
  // 这条记忆是「谁」说的，写侧知道，不需要模型再猜一遍。只在三个线索全空时兜底，
  // 不覆盖模型给出的更强线索（显式 uid/unionid 仍然优先）。
  const authorHints: PersonHint[] = [];
  const authorUserId = typeof record.userId === "string" ? record.userId.trim() : "";
  if (authorUserId !== "" && authorUserId !== DEFAULT_ISOLATION_ID && !PERSON_ROLE_TOKENS.has(authorUserId.toLowerCase())) {
    authorHints.push({
      platform: EPISODE_SPEAKER_PLATFORM,
      platformId: authorUserId,
      ...(speakerNameRaw !== "" ? { displayName: speakerNameRaw } : {}),
    });
  }
  if (participants.length === 0 && speakerHints.length === 0 && mentioned.length === 0 && authorHints.length === 0) return 0;

  try {
    const { persons } = await linkMemoryToPersons(ctx.store, ctx.tenant, {
      recordId: record.id,
      participants: participants.length > 0 ? participants : authorHints,
      speaker: speakerHints[0],
      mentioned,
    });
    if (persons.length === 0) return 0;
    bag.persons = persons;
    record.metadata = bag as unknown as MemoryRecord["metadata"];
    return persons.length;
  } catch (err) {
    ctx.logger?.warn?.(
      `${TAG} [persons] link failed (non-fatal, record kept) id=${record.id}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return 0;
  }
}

function formatLocalDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}