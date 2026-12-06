/**
 * P2 她自己的生活（soul_agent_life）：从事件里提炼「她喜欢什么 / 受不了什么 / 平常在干什么」。
 *
 * 四条取舍写在这里，免得日后重推：
 *
 * 1) 只认**她自己说过的话**。episode 里同时有他的立场与她的立场，只有她那半句能当依据。
 *    「你说你想吃白米饭」与「我说那我投白米饭」在文本里几乎一样长，靠提示词钉边界，
 *    再靠**逐字回查**兜底：evidence 必须能在她那句话原文里原样找到，找不到就丢。
 *    这条 gate 是这条通道唯一的防编造手段——没有它，模型会把「她在配合你」写成「她喜欢这个」，
 *    而一条编出来的口味会一直挂在卡上。
 *
 * 2) 素材只取生活类 episode（preference / daily / mood_shift / tease）。spec 写的是
 *    daily/preference 两条，但生产上这两类只有个位数，且「我受不了加班到十点」这种生活事实
 *    常常落在 mood_shift 里。放宽到生活四类，代价是每轮多给模型几条工作外的句子，
 *    换来的是这条通道真的能长出东西；工作类（work/praise/resignation…）仍然一律不进。
 *
 * 3) 每栏最多留 MAX_ACTIVE_PER_FIELD 条 active，多的按 confidence 从低到高退休。
 *    卡面每栏只印一行（我最喜欢X），留着十几条只会让读面每轮排序抖动、快照 hash 抖。
 *    退休不删行——口味变了也是她的经历。
 *
 * 4) 抽不出就 0 条。宁可这一轮什么都没长，不可把一句客套写成偏好。
 */

import { createHash } from "node:crypto";

import type { CoreTenant } from "../store/types.js";
import type { SoulAgentLifeField, SoulAgentLifeInsert, SoulAgentLifeRow } from "../store/soul-event-types.js";
import type { SoulEpisode } from "./types.js";
import { AGENT_LIFE_SYSTEM_PROMPT, agentSaidOf, buildAgentLifePrompt } from "./agent-life-prompt.js";
import { cosine } from "./gates.js";

/** 模块只依赖这些方法，且全部可选：缺实现时各自跳过，绝不伪造生活事实。 */
export interface AgentLifeStorePort {
  upsertSoulAgentLife?: (
    tenant: CoreTenant | undefined,
    insert: SoulAgentLifeInsert,
  ) => Promise<SoulAgentLifeRow | null> | SoulAgentLifeRow | null;
  listSoulAgentLife?: (
    tenant?: CoreTenant,
    opts?: { status?: "active" | "retired"; field?: SoulAgentLifeField; limit?: number },
  ) => Promise<SoulAgentLifeRow[]> | SoulAgentLifeRow[];
  retireSoulAgentLife?: (
    tenant: CoreTenant | undefined,
    lifeId: string,
    at?: string,
  ) => Promise<boolean> | boolean;
}

export interface AgentLifeMaintenanceResult {
  /** 看过的事件条数（生活类）。 */
  scanned: number;
  /** 真正送给模型的事件条数（有上限）。 */
  prompted: number;
  /** 模型给出的候选条数。 */
  items: number;
  /** 因 evidence 在原文里找不到被丢掉的条数（防编造）。 */
  rejectedNoEvidence: number;
  /** 因 field/statement 形状不对被丢掉的条数。 */
  rejectedShape: number;
  /** 真正写库的条数。 */
  written: number;
  /** 本轮退休的条数（每栏超限）。 */
  retired: number;
  /** 本轮因同栏语义重复被并掉的条数（P6；没有向量器时为 0）。 */
  deduped?: number;
  /** 跳过原因（无 LLM / 无事件 / 无写面）。 */
  skipped?: string;
}

export interface AgentLifeMaintenanceArgs {
  store: AgentLifeStorePort;
  tenant?: CoreTenant;
  /** 本 tick 的事件源。 */
  episodes?: readonly SoulEpisode[];
  now?: string;
  /**
   * 向量器（P6 2026-11-25）：同一栏里说的是同一件事的两条要并成一条。
   * 缺席=跳过这步（不拿词面相似冒充语义同义）。
   *
   * 为什么这条通道也需要它：生产实测 likes 这一栏 56 行里 50 行是同一件事的十几种说法
   * （「白米饭配热汤，很治愈，投这个」／「白米饭配个热汤就很治愈」／「米饭热热地端上来，心里就松了」…）。
   * 每栏只留 3 条 active 的上限把音量压住了，但压住的是**条数**，不是**重复**：
   * 3 条 active 里两条仍是同一件事，卡面就两行都在说他爱吃米饭。
   */
  embed?: (text: string) => Promise<number[]>;
  /** LLM 运行器；不传则本条通道整体跳过（只记账，不改库）。 */
  llm?: {
    run(params: {
      prompt: string;
      systemPrompt?: string;
      taskId: string;
      timeoutMs?: number;
      maxTokens?: number;
    }): Promise<string>;
  };
  logger?: { warn?: (msg: string) => void };
}

/** 生活类事件：她的**口味**从这些句子里长，工作类一律不进。 */
export const AGENT_LIFE_SOURCE_KINDS: ReadonlySet<string> = new Set([
  "preference",
  "daily",
  "mood_shift",
  "tease",
]);

/**
 * P6（2026-11-25）：**日子**（doings，我这两天在弄什么）的来源比口味宽一档。
 *
 * 为什么不能沿用上面那四类：她「正在过的日子」在生产上几乎全落在 work 类事件里
 * （对着报表、补丁、部署这些事说话），而 work 被口味通道排除在外——如果 doings 也只吃
 * 那四类，这一栏就会和今天一样恒空，「她手上正忙着什么」永远问不出来。
 *
 * 为什么不能整条通道放宽：工作句子能说明她在忙什么，不能说明她喜欢吃什么。
 * 拿「我在对那个补丁」推出「我喜欢对补丁」就是编造。所以只放开 doings 一栏，
 * 且在解析侧逐条落实：likes / dislikes / routine 的 evidence 仍只许来自生活四类。
 */
export const AGENT_LIFE_DOINGS_SOURCE_KINDS: ReadonlySet<string> = new Set([
  ...AGENT_LIFE_SOURCE_KINDS,
  "work",
]);

/** 每栏最多留几条 active：卡面每栏只印一行，留三条足以覆盖「最近常说的那几样」。 */
export const MAX_ACTIVE_PER_FIELD = 3;

/** 每条 statement 上限：卡面一行装不下长句，超了截断反而更糟，所以直接拒收。 */
const STATEMENT_MAX_CHARS = 40;

const FIELD_SET: ReadonlySet<string> = new Set(["likes", "dislikes", "routine", "doings"]);

function oneLine(text: unknown): string {
  return String(text ?? "").replace(/\s+/gu, " ").trim();
}

function squash(text: string): string {
  return String(text ?? "").replace(/[\s「」『』“”‘’"'…·,，。；;:：!！?？、]/g, "");
}

/** 模型输出剥壳：容忍 Markdown 代码块与前后废话。 */
function stripFence(raw: string): string {
  const text = String(raw ?? "").trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/u.exec(text);
  if (fenced && fenced[1]) return fenced[1].trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  return start >= 0 && end > start ? text.slice(start, end + 1) : text;
}

interface Candidate {
  field: SoulAgentLifeField;
  statement: string;
  evidenceEventIds: string[];
}

/**
 * 解析模型输出，并用「evidence 逐字能在她原话里找到」做硬门。
 *
 * 一条候选只有在它能指向某条真实 episode、且 evidence 是那条 episode 里她原话的子串时才成立。
 * 同一个 statement 被多条 episode 支持时合并证据（confidence 随证据条数升，封顶 0.9）。
 */
export function parseAgentLifeOutput(
  raw: string,
  episodes: readonly SoulEpisode[],
): { candidates: Candidate[]; rejectedNoEvidence: number; rejectedShape: number } {
  let rejectedNoEvidence = 0;
  let rejectedShape = 0;
  const byId = new Map<string, SoulEpisode>();
  for (const ep of episodes) byId.set(ep.episodeId, ep);
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripFence(raw));
  } catch {
    return { candidates: [], rejectedNoEvidence: 0, rejectedShape: 1 };
  }
  const items = (parsed as { items?: unknown })?.items;
  if (!Array.isArray(items)) return { candidates: [], rejectedNoEvidence: 0, rejectedShape: 1 };
  const merged = new Map<string, Candidate>();
  for (const item of items) {
    const rec = item as { field?: unknown; statement?: unknown; evidence?: unknown; episodeId?: unknown };
    const field = oneLine(rec.field);
    const statement = oneLine(rec.statement);
    const evidence = oneLine(rec.evidence);
    const episodeId = oneLine(rec.episodeId);
    if (!FIELD_SET.has(field) || statement === "" || statement.length > STATEMENT_MAX_CHARS) {
      rejectedShape += 1;
      continue;
    }
    // 逐字回查：evidence 必须是某条 episode 里「她说的」那段的子串。
    // episodeId 给了就只查那一条（更严）；没给就全量查（兼容模型漏填）。
    // P6：doings 可以引 work 类事件，其余三栏不行——工作句子能说明她在忙什么，
    // 不能说明她喜欢什么。不在这里拦，模型就会把「我在对补丁」写成「我喜欢对补丁」。
    const eligible = (ep: SoulEpisode): boolean =>
      field === "doings" || AGENT_LIFE_SOURCE_KINDS.has(String(ep.kind ?? ""));
    const haystacks: string[] = [];
    if (episodeId !== "" && byId.has(episodeId)) {
      const one = byId.get(episodeId)!;
      if (eligible(one)) haystacks.push(agentSaidOf(one));
    } else {
      for (const ep of episodes) if (eligible(ep)) haystacks.push(agentSaidOf(ep));
    }
    const hit = evidence !== "" && evidence.length >= 4 && haystacks.some((h) => h !== "" && h.includes(evidence));
    if (!hit) {
      rejectedNoEvidence += 1;
      continue;
    }
    const key = field + "\u0001" + squash(statement);
    const prev = merged.get(key);
    if (prev) {
      if (episodeId !== "" && !prev.evidenceEventIds.includes(episodeId)) prev.evidenceEventIds.push(episodeId);
      continue;
    }
    merged.set(key, {
      field: field as SoulAgentLifeField,
      statement,
      evidenceEventIds: episodeId === "" ? [] : [episodeId],
    });
  }
  return { candidates: [...merged.values()], rejectedNoEvidence, rejectedShape };
}

/**
 * 同栏语义去重：同一栏里说的是同一件事的多行并成一行（P6 2026-11-25）。
 *
 * 判据与 persona 的语义去重同族：两两 cos ≥ AGENT_LIFE_DEDUP_EDGE 连边，并查集成簇，
 * 每簇留 confidence 最高、其次 created_at 最早的那条，其余写 retired。
 * 阈值 0.90 是实测定的：生产 6 条 active 两两 cos 里，同一件事的十几种说法落在 0.93~0.98
 * （「白米饭配热汤，很治愈，投这个」~「白米饭配个热汤就很治愈」= 0.931；
 * 「库的钥匙往外递，这个真不行」~「把库的钥匙往外递，这个真不行」= 0.977），
 * 而「库的钥匙往外递」~「库的钥匙不往外递」= 0.798 —— 后者是同一边界的两种说法但方向相反，
 * 并掉会丢一条；0.90 落在两群中间，既不漏并也不误并。
 *
 * 只在 embed 接缝在场时跑；没有向量器就整段跳过（不拿词面相似冒充语义同义）。
 */
const AGENT_LIFE_DEDUP_EDGE = 0.9;

async function dedupeAgentLifeByEmbedding(args: {
  store: AgentLifeStorePort;
  tenant?: CoreTenant;
  embed: (text: string) => Promise<number[]>;
  now: string;
  logger?: { warn?: (msg: string) => void };
}): Promise<number> {
  const { store, tenant, embed, now } = args;
  const active = (await Promise.resolve(store.listSoulAgentLife?.(tenant, { status: "active", limit: 200 }))) ?? [];
  let retired = 0;
  const byField = new Map<string, SoulAgentLifeRow[]>();
  for (const row of active) {
    const arr = byField.get(row.field) ?? [];
    arr.push(row);
    byField.set(row.field, arr);
  }
  for (const rows of byField.values()) {
    if (rows.length < 2) continue;
    const vectors: number[][] = [];
    for (const row of rows) {
      try {
        vectors.push(await embed(row.statement));
      } catch {
        vectors.push([]);
      }
    }
    const parent = rows.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
    for (let i = 0; i < rows.length; i += 1) {
      for (let j = i + 1; j < rows.length; j += 1) {
        const a = vectors[i]!;
        const b = vectors[j]!;
        if (a.length === 0 || b.length === 0) continue;
        if (cosine(a, b) >= AGENT_LIFE_DEDUP_EDGE) parent[find(i)] = find(j);
      }
    }
    const groups = new Map<number, SoulAgentLifeRow[]>();
    rows.forEach((row, i) => {
      const root = find(i);
      const arr = groups.get(root) ?? [];
      arr.push(row);
      groups.set(root, arr);
    });
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      // 留 confidence 最高的；同 confidence 留更早的那条（先说的更接近事实发生的时候）。
      const keep = group.slice().sort((x, y) => (y.confidence - x.confidence) || String(x.created_at).localeCompare(String(y.created_at)))[0]!;
      for (const row of group) {
        if (row.life_id === keep.life_id) continue;
        const ok = await Promise.resolve(store.retireSoulAgentLife?.(tenant, row.life_id, now));
        if (ok) retired += 1;
      }
    }
  }
  return retired;
}
/** 证据越多越可信：1 条 0.5，2 条 0.6，3 条 0.7…封顶 0.9。只有 1 条也照收，但不会冒充确定。 */
function confidenceFor(evidenceCount: number): number {
  const base = 0.5 + 0.1 * Math.max(0, Math.min(4, evidenceCount - 1));
  return Math.round(Math.min(0.9, base) * 100) / 100;
}

export async function runAgentLifeMaintenance(args: AgentLifeMaintenanceArgs): Promise<AgentLifeMaintenanceResult> {
  const { store } = args;
  const now = args.now ?? new Date().toISOString();
  const logger = args.logger;
  const result: AgentLifeMaintenanceResult = {
    scanned: 0,
    prompted: 0,
    items: 0,
    rejectedNoEvidence: 0,
    rejectedShape: 0,
    written: 0,
    retired: 0,
  };

  if (typeof store.upsertSoulAgentLife !== "function") {
    result.skipped = "no_store";
    return result;
  }
  if (!args.llm) {
    result.skipped = "no_llm";
    return result;
  }

  // 只取生活类、按时间新→旧；同一句被反复提到时最新的证据更好用。
  const lifeEps = (args.episodes ?? [])
    .filter((ep) => AGENT_LIFE_DOINGS_SOURCE_KINDS.has(String(ep.kind ?? "")))
    .filter((ep) => agentSaidOf(ep) !== "")
    .slice()
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  result.scanned = lifeEps.length;
  if (lifeEps.length === 0) {
    result.skipped = "no_episode";
    return result;
  }

  const batch = lifeEps.slice(0, 20);
  result.prompted = batch.length;
  let raw: string;
  try {
    raw = await args.llm.run({
      prompt: buildAgentLifePrompt(batch, now),
      systemPrompt: AGENT_LIFE_SYSTEM_PROMPT,
      taskId: "memory.soul-agent-life",
      timeoutMs: 60_000,
      // 与 traitJudge 同口径：小预算时推理会把 content 吃光、返回空串。
      maxTokens: 16_384,
    });
  } catch (err) {
    // 模型故障只记账不抛：生活事实是派生视图，下一 tick 会在同一批证据上重算。
    result.skipped = `llm: ${err instanceof Error ? err.message : String(err)}`;
    logger?.warn?.(`[soul-agent-life] llm failed: ${result.skipped}`);
    return result;
  }

  const parsed = parseAgentLifeOutput(raw, batch);
  result.items = parsed.candidates.length;
  result.rejectedNoEvidence = parsed.rejectedNoEvidence;
  result.rejectedShape = parsed.rejectedShape;

  for (const cand of parsed.candidates) {
    try {
      const written = await Promise.resolve(
        store.upsertSoulAgentLife(args.tenant, {
          life_id: soulAgentLifeIdOf(cand.field, cand.statement),
          field: cand.field,
          statement: cand.statement,
          confidence: confidenceFor(cand.evidenceEventIds.length),
          evidence_event_ids_json: JSON.stringify(cand.evidenceEventIds),
          status: "active",
          updated_at: now,
        }),
      );
      if (written) result.written += 1;
    } catch (err) {
      logger?.warn?.(`[soul-agent-life] upsert failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // P6（2026-11-25）：同栏语义去重。放在收口之前——先把「同一件事的十几种说法」并成一条，
  // 再按条数收口，否则 3 条 active 里可能两条说的是同一件事（卡面就两行都在说他爱吃米饭）。
  if (args.embed && typeof store.retireSoulAgentLife === "function" && typeof store.listSoulAgentLife === "function") {
    try {
      result.deduped = await dedupeAgentLifeByEmbedding({
        store,
        tenant: args.tenant,
        embed: args.embed,
        now,
        ...(logger ? { logger } : {}),
      });
    } catch (err) {
      logger?.warn?.("[soul-agent-life] dedupe failed: " + (err instanceof Error ? err.message : String(err)));
    }
  }

  // 每栏收口：超过 MAX_ACTIVE_PER_FIELD 时按 confidence 从低到高退休。
  if (typeof store.listSoulAgentLife === "function" && typeof store.retireSoulAgentLife === "function") {
    try {
      const active = (await Promise.resolve(store.listSoulAgentLife(args.tenant, { status: "active", limit: 200 }))) ?? [];
      const byField = new Map<string, SoulAgentLifeRow[]>();
      for (const row of active) {
        const arr = byField.get(row.field) ?? [];
        arr.push(row);
        byField.set(row.field, arr);
      }
      for (const rows of byField.values()) {
        if (rows.length <= MAX_ACTIVE_PER_FIELD) continue;
        // 读面已按 confidence 高→低排；留下前 MAX_ACTIVE_PER_FIELD 条，其余退休。
        const doomed = rows.slice(MAX_ACTIVE_PER_FIELD);
        for (const row of doomed) {
          const ok = await Promise.resolve(store.retireSoulAgentLife(args.tenant, row.life_id, now));
          if (ok) result.retired += 1;
        }
      }
    } catch (err) {
      logger?.warn?.(`[soul-agent-life] retire failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return result;
}

/**
 * 稳定 id：与 store 侧 soulAgentLifeIdFor 必须同算法。
 *
 * 这里重写一份而不是从 store 层 import：core/soul 过去一直不依赖 core/store 的实现细节
 * （只依赖类型），为一行 id 打破这条边界不划算。两处算法的一致性由单测钉住
 * （agent-life-maintenance.test.ts「与 store 侧同 id」）。
 */
export function soulAgentLifeIdOf(field: SoulAgentLifeField, statement: string): string {
  // 与 store 侧 soulAgentLifeIdFor 完全同形（field + \u0001 + squash 的 sha256 前 16 位）。
  // 两处一致性由单测钉住：拷贝改了这里没改那里会立刻红。
  return "life-" + createHash("sha256").update(field + "\u0001" + squash(statement)).digest("hex").slice(0, 16);
}
