/**
 * 关系状态写者（P2 §4.4）：把已落库事件里的关系事实，确定性累加成「我对某人此刻的
 * 信任/亲近/尊重/亏欠」，并把每次变化写进 soul_person_state_events。
 *
 * 为什么必须确定性、且不做心理推断（spec §9）：
 *  - 状态只能从 history.ts 已有的 relationship 事实（trust/conflict/repair）来；
 *    抽不到就不写，不拿 valence/情绪分猜「他现在信不信我」。
 *  - 归属只在「这条事件恰好只涉及一个人」时成立（persons_json 长度 === 1）；
 *    0 个或 ≥2 个人一律不猜——把两个人的态度记到一个人头上，比不记更糟。
 *  - 同一事件重放不重复累加：已进 evidence_event_ids_json 的 episode 直接跳过。
 *    维护 tick 会重算派生视图，没有这层幂等，信任分会随 tick 次数单调漂移。
 *  - 态度会回淡：一次好感不是永久的。每条证据按 2^(-ageDays/PERSON_STATE_HALF_LIFE_DAYS)
 *    加权；已落库的旧值在叠加新证据之前，先按同一半衰期朝 0.5 基线回淡。于是库里的四轴
 *    恒等于「到此刻已含衰减的真实值」，读侧不再乘因子（与 trait 稳态同一哲学）。
 *    回淡的目标是 0.5（关系的中性起点）而不是 0：压到 0 等于宣布「完全没有信任」，
 *    那是失真不是回淡。
 *  - 衰减只在时间跨度上起作用：age=0（同一时刻、或时刻不可解析）权重恰为 1，
 *    与「不衰减」逐位一致。
 *
 * 常量直接写在代码里（用户拍板：不新增配置项/开关/环境变量）。
 */

import { textHash } from "./gates.js";
import { factsFromEpisode, type HistoryFact } from "./history.js";
import { deriveMetaPerception, serializeMetaPerception } from "./meta-perception.js";
import type { SoulEpisode } from "./types.js";
import type { SoulPersonStateEventInsert, SoulPersonStateInsert, SoulPersonStateRow } from "../store/soul-event-types.js";
import type { CoreTenant } from "../store/types.js";

export type PersonStateAxis = "trust" | "affinity" | "respect" | "obligation";

/** 四轴起点：没有旧行时从 0.5 开始（既不是满分也不是零分，避免第一件事把人打成负分）。 */
export const PERSON_STATE_AXIS_DEFAULTS: Readonly<Record<PersonStateAxis, number>> = {
  trust: 0.5,
  affinity: 0.5,
  respect: 0.5,
  obligation: 0.5,
};

/** 证据再多也不把 confidence 推到 1：关系状态永远有下一步可能推翻它。 */
export const PERSON_STATE_MAX_CONFIDENCE = 0.9;
export const PERSON_STATE_BASE_CONFIDENCE = 0.5;
/** 每多一条新证据 +0.05；到 8 条封顶。 */
export const PERSON_STATE_CONFIDENCE_STEP = 0.05;

/**
 * 态度回淡的半衰期（天）。关系比情绪慢（心境 48h）、比性格快（性格是稳态、不回淡）：
 * 120 天 ≈ 四个月不联系，好感/信任的「偏离量」掉回一半；两年出头剩不到 2%。
 * 为什么是常量：与四轴默认值、delta 表同一口径（不新增配置项/开关/环境变量）。
 */
export const PERSON_STATE_HALF_LIFE_DAYS = 120;

/** 一天的毫秒数：时刻差先折成「天」，再进半衰期公式。 */
const DAY_MS = 86_400_000;

/**
 * 两条时刻之间的天数（now - at），负数与非有限一律归 0。
 * 时刻不可解析时返回 0 = 当作「刚发生」：宁可把证据算热，也不静默丢掉一条证据。
 */
export function personStateAgeDays(at: string, now: string): number {
  const t = Date.parse(at);
  const n = Date.parse(now);
  if (!Number.isFinite(t) || !Number.isFinite(n)) return 0;
  const days = (n - t) / DAY_MS;
  return Number.isFinite(days) && days > 0 ? days : 0;
}

/**
 * 时间权重 w = 2^(-ageDays / halfLifeDays)。
 *  - ageDays <= 0（同刻 / 不可解析）→ 1：刚发生的事不打折；
 *  - halfLifeDays 非有限或 <= 0 → 1：等于关掉衰减（单测用它做「原实现」对照）。
 */
export function personStateDecayWeight(
  ageDays: number,
  halfLifeDays: number = PERSON_STATE_HALF_LIFE_DAYS,
): number {
  if (!Number.isFinite(halfLifeDays) || halfLifeDays <= 0) return 1;
  if (!Number.isFinite(ageDays) || ageDays <= 0) return 1;
  const w = Math.pow(2, -ageDays / halfLifeDays);
  return Number.isFinite(w) && w >= 0 ? w : 0;
}

/**
 * 已落库状态的时间回淡：只缩「偏离基线」的那部分，基线本身不动。
 * 目标因此是 0.5（中性起点），不是 0——回淡不等于把人打成零分。
 *
 * 精度为什么不是 clamp01 的 4 位小数：回淡是**增量落库**路径，每 tick 从上一个
 * 落库值再回淡一次。4 位小数（1e-4）会把「每 tick 的变化量」直接吃掉——
 * 维护 tick 是 10 分钟/1 小时量级时，0.08 的偏差每次只掉 1.9e-5（< 5e-5 的舍入阈值），
 * 永远被舍回原值，0.58 会一直停在 0.58，回淡静默失效（实测 tick=10min/1h 时
 * 120 天后仍是 0.58，而真值 0.54）。这里改用 1e-10：比任何真实 tick 的变化量
 * 小 6 个数量级以上，只用来清掉浮点噪声（十年后的 0.5000000003 收敛成干净的 0.5），
 * 不会把回淡量化掉。
 */
export function decayPersonStateAxes(
  axes: Readonly<Record<PersonStateAxis, number>>,
  ageDays: number,
  halfLifeDays: number = PERSON_STATE_HALF_LIFE_DAYS,
): Record<PersonStateAxis, number> {
  const w = personStateDecayWeight(ageDays, halfLifeDays);
  // w === 1（同刻 / 关掉衰减）：原样返回，绝不重算——保证「同日输出与不衰减逐位一致」。
  if (w === 1) {
    return {
      trust: axes.trust,
      affinity: axes.affinity,
      respect: axes.respect,
      obligation: axes.obligation,
    };
  }
  const out = {} as Record<PersonStateAxis, number>;
  for (const axis of Object.keys(PERSON_STATE_AXIS_DEFAULTS) as PersonStateAxis[]) {
    const base = PERSON_STATE_AXIS_DEFAULTS[axis];
    out[axis] = clampUnit(base + (axes[axis] - base) * w);
  }
  return out;
}

/** 单条事实对四轴的影响。数值是产品手感（可调要改代码，不开口子）：
 *  - 把判断权交给我：信任 +0.08、尊重 +0.03；
 *  - 开始不放心：信任 -0.10、亲近 -0.03（比正向更重，失信是关系里更贵的事）；
 *  - 冲突未修复：信任 -0.05、亲近 -0.04、尊重 -0.02；
 *  - 修复：信任 +0.06、亲近 +0.05、尊重 +0.02（补上不等于没发生，所以低于单次信任上行）。
 */
export const PERSON_STATE_DELTAS: Readonly<Record<string, Partial<Record<PersonStateAxis, number>>>> = {
  "trust:up": { trust: 0.08, respect: 0.03 },
  "trust:down": { trust: -0.1, affinity: -0.03 },
  conflict: { trust: -0.05, affinity: -0.04, respect: -0.02 },
  repair: { trust: 0.06, affinity: 0.05, respect: 0.02 },
};

/** 事实 → 轴增量。self 层事实（failure/promise/review）对关系状态没有贡献，返回空对象。 */
export function personStateDeltaForFact(fact: HistoryFact): Partial<Record<PersonStateAxis, number>> {
  if (fact.layer !== "relationship") return {};
  if (fact.kind === "trust") {
    if (fact.direction === "up") return PERSON_STATE_DELTAS["trust:up"]!;
    if (fact.direction === "down") return PERSON_STATE_DELTAS["trust:down"]!;
    return {};
  }
  return PERSON_STATE_DELTAS[fact.kind] ?? {};
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, Number(v.toFixed(4))));
}

/**
 * 回淡专用：只夹到 [0,1] 并保留 10 位小数（理由见 decayPersonStateAxes 注释）。
 * 与 clamp01 的区别只在精度，用于「按时间缩偏离量」这一步，不用于叠加证据。
 */
function clampUnit(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, Number(v.toFixed(10))));
}

function parseIds(json: string | undefined): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string" && x !== "") : [];
  } catch {
    return [];
  }
}

/** 事件行 id 确定性：同一 (person, episode, field, 那条原话) 只写一次（重放不翻倍）。 */
function stateEventId(personKey: string, fact: HistoryFact, field: string): string {
  const episode = fact.episodeIds[0] ?? "no-episode";
  return "pse:" + personKey + ":" + episode + ":" + field + ":" + textHash(fact.kind + "|" + fact.text);
}

export interface DerivedPersonState {
  state: SoulPersonStateInsert;
  events: SoulPersonStateEventInsert[];
}

/**
 * 纯派生：给定一个人、他此前状态和一批事件，算出「新的状态行 + 需要追加的审计行」。
 * 返回 null 表示这批事件与这个人无关（不建行、不写审计）。
 */
export function derivePersonState(args: {
  personKey: string;
  previous: SoulPersonStateRow | null;
  episodes: SoulEpisode[];
  now: string;
  /** 只给单测用：Infinity（或 <=0）等于关掉衰减，用来证明「同日输出逐位一致」。 */
  halfLifeDays?: number;
}): DerivedPersonState | null {
  const { personKey, previous, episodes, now } = args;
  const halfLife = args.halfLifeDays ?? PERSON_STATE_HALF_LIFE_DAYS;
  const mine = episodes.filter((ep) => Array.isArray(ep.persons) && ep.persons.length === 1 && ep.persons[0] === personKey);
  if (mine.length === 0) return null;

  const facts = mine
    .flatMap((ep) => factsFromEpisode(ep))
    .filter((f) => f.layer === "relationship")
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));

  const seen = new Set(parseIds(previous?.evidence_event_ids_json));
  const newFacts = facts.filter((f) => f.episodeIds.every((id) => !seen.has(id)));

  // 增量路径（读上次值再叠加）而不是折叠重算：旧值必须先按「距上次写入过了多久」
  // 朝基线回淡，再叠新证据。指数回淡可组合（2^-(a+b)/H = 2^-a/H · 2^-b/H），所以
  // 高频 tick 与一次性大跨度回淡结果等价，且不会二次衰减。
  const storedAxes: Record<PersonStateAxis, number> = {
    trust: clamp01(previous?.trust ?? PERSON_STATE_AXIS_DEFAULTS.trust),
    affinity: clamp01(previous?.affinity ?? PERSON_STATE_AXIS_DEFAULTS.affinity),
    respect: clamp01(previous?.respect ?? PERSON_STATE_AXIS_DEFAULTS.respect),
    obligation: clamp01(previous?.obligation ?? PERSON_STATE_AXIS_DEFAULTS.obligation),
  };
  const axes = decayPersonStateAxes(
    storedAxes,
    previous ? personStateAgeDays(previous.updated_at, now) : 0,
    halfLife,
  );
  const events: SoulPersonStateEventInsert[] = [];
  for (const fact of newFacts) {
    const delta = personStateDeltaForFact(fact);
    // 证据本身也按年龄打折：补录一条半年前的事实，不该按「今天刚发生」的分量算。
    const weight = personStateDecayWeight(personStateAgeDays(fact.at, now), halfLife);
    for (const field of Object.keys(delta) as PersonStateAxis[]) {
      const step = (delta[field] ?? 0) * weight;
      if (step === 0) continue;
      const oldValue = axes[field];
      const newValue = clamp01(oldValue + step);
      if (newValue === oldValue) continue;
      axes[field] = newValue;
      events.push({
        id: stateEventId(personKey, fact, field),
        person_key: personKey,
        event_id: fact.episodeIds[0] ?? null,
        field,
        old_value: oldValue,
        new_value: newValue,
        reason: fact.text.slice(0, 160),
        at: fact.at,
      });
    }
  }

  const evidence = Array.from(new Set([...seen, ...facts.flatMap((f) => f.episodeIds)]));
  const lastAt = mine.reduce((acc, ep) => (ep.at > acc ? ep.at : acc), previous?.last_interaction_at ?? "");
  const confidence = clamp01(
    Math.min(
      PERSON_STATE_MAX_CONFIDENCE,
      (previous?.confidence ?? PERSON_STATE_BASE_CONFIDENCE) + PERSON_STATE_CONFIDENCE_STEP * newFacts.length,
    ),
  );

  return {
    state: {
      person_key: personKey,
      trust: axes.trust,
      affinity: axes.affinity,
      respect: axes.respect,
      obligation: axes.obligation,
      boundaries_json: previous?.boundaries_json ?? "{}",
      // 对方模型（ADR-0040）：不再是「把上一次的原样搬过去」——每次都从窗口内事件重算，
      // rows 是重算结果不是追加；与四轴不同，这里**不做衰减**，窗口内计数就是事实。
      model_json: serializeMetaPerception(deriveMetaPerception({ personKey, episodes: mine, now })),
      last_interaction_at: lastAt === "" ? null : lastAt,
      evidence_event_ids_json: JSON.stringify(evidence),
      confidence,
      updated_at: now,
    },
    events,
  };
}

/** 写者只依赖这些可选 store 能力（缺失时整体跳过，与人物档案通道同一惯例）。 */
export interface PersonStateStorePort {
  listSoulEpisodes?: (tenant?: CoreTenant, opts?: { limit?: number; includeArchived?: boolean }) => SoulEpisode[] | Promise<SoulEpisode[]>;
  listSoulPersonStates?: (tenant?: CoreTenant) => SoulPersonStateRow[] | Promise<SoulPersonStateRow[]>;
  /** 返回值只用于「写成功了没有」的 await 边界；具体形状由 store 实现决定（created/updated 或整行）。 */
  upsertSoulPersonState?: (tenant: CoreTenant | undefined, row: SoulPersonStateInsert) => unknown;
  insertSoulPersonStateEvents?: (
    tenant: CoreTenant | undefined,
    rows: SoulPersonStateEventInsert[],
  ) => { inserted: number } | Promise<{ inserted: number }>;
}

export interface PersonStateMaintenanceResult {
  /** 本轮观察到、且只涉及一个人的 person 数。 */
  persons: number;
  /** 实际 upsert 的状态行数。 */
  updated: number;
  /** 实际新增的审计行数（幂等命中的重复行不计）。 */
  events: number;
}

/**
 * 维护 tick 的写者：按人聚合事件 → 派生 → upsert 状态 + 追加审计。
 * episodes 可由调用方直接传（tick 里已经有 episodePool，避免再查一次库）。
 */
export async function runPersonStateMaintenance(args: {
  store: PersonStateStorePort;
  tenant: CoreTenant;
  episodes?: SoulEpisode[];
  now?: string;
  logger?: { warn?: (msg: string) => void };
}): Promise<PersonStateMaintenanceResult> {
  const { store, tenant } = args;
  const now = args.now ?? new Date().toISOString();
  const result: PersonStateMaintenanceResult = { persons: 0, updated: 0, events: 0 };
  let episodes = args.episodes;
  if (!episodes) {
    if (typeof store.listSoulEpisodes !== "function") return result;
    episodes = (await store.listSoulEpisodes(tenant, { limit: 500 })) ?? [];
  }
  const keys = new Set<string>();
  for (const ep of episodes) {
    if (Array.isArray(ep.persons) && ep.persons.length === 1 && ep.persons[0]) keys.add(ep.persons[0]);
  }
  if (keys.size === 0) return result;

  const existing =
    typeof store.listSoulPersonStates === "function" ? ((await store.listSoulPersonStates(tenant)) ?? []) : [];
  const byKey = new Map(existing.map((row) => [row.person_key, row]));
  const upsert = store.upsertSoulPersonState;
  const appendEvents = store.insertSoulPersonStateEvents;
  if (typeof upsert !== "function") return result;

  for (const key of keys) {
    result.persons += 1;
    try {
      const derived = derivePersonState({ personKey: key, previous: byKey.get(key) ?? null, episodes, now });
      if (!derived) continue;
      await Promise.resolve(upsert.call(store, tenant, derived.state));
      result.updated += 1;
      if (derived.events.length > 0 && typeof appendEvents === "function") {
        const written = await Promise.resolve(appendEvents.call(store, tenant, derived.events));
        result.events += written?.inserted ?? 0;
      }
    } catch (err) {
      args.logger?.warn?.(
        "[soul-person-state] " + key + " 写入失败：" + (err instanceof Error ? err.message : String(err)),
      );
    }
  }
  return result;
}
