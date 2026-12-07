/**
 * 未完的事（openLoops）的选取：活跃窗内照旧念，超窗的不主动提。
 *
 * 为什么要这一层：`listSoulPromises({ status: "open" })` 只按库顺序取前三条，一条永不关闭的
 * 承诺会长期占着尾三位，把新出现的未完事挤出去。人不是这样——旧事不主动提，被问起才想起来。
 *
 * 三条口径：
 *   1) 只给数据、不给结论：产出的仍是承诺原话，不加「已过期/已搁置」之类判断；
 *   2) 时效只影响这一轮的尾巴，不碰库（不改 status、不写回、不标 stale）；
 *   3) 不确定就多提：时刻不可解析的行算活跃（宁多提，不误杀），此刻不可解析则整体退回原顺序。
 */
import { behaviorBigrams } from "./behavior-evidence.js";

/**
 * 一行承诺的最小读面：只取判定需要的字段。
 * 真行是 SoulPromiseRecord（promiseId/content/status/source/refKey/createdAt/updatedAt）；
 * `at` 是形状漂移时的兜底字段名，不假设库一定给。
 */
export interface OpenLoopRow {
  content?: unknown;
  updatedAt?: unknown;
  createdAt?: unknown;
  at?: unknown;
}

export interface SelectOpenLoopsOptions {
  /** 观测时刻（assembleSoulTurn 的 turnNow）。不可解析时退回旧口径。 */
  now: string;
  /** 本轮用户原话：只有它能把超窗的旧事唤回来。 */
  focusText?: string;
  /** 活跃组上限（= OPEN_LOOPS_MAX）。 */
  max: number;
  /** 活跃窗（天），由 card-service 的 OPEN_LOOP_ACTIVE_DAYS 传入。 */
  activeDays: number;
}

const DAY_MS = 86400000;

function oneLine(text: unknown): string {
  return String(text ?? "").replace(/\s+/gu, " ").trim();
}

/**
 * 最近活动时刻：updatedAt 优先，其次 createdAt，再次 at，取第一个可解析的值。
 * 一个都不可解析时返回 null —— 调用方把 null 当活跃处理。
 */
function activityMsOf(row: OpenLoopRow | null | undefined): number | null {
  if (row === null || typeof row !== "object") return null;
  const keys = ["updatedAt", "createdAt", "at"] as const;
  for (const key of keys) {
    const raw = row[key];
    if (typeof raw !== "string" || raw.trim() === "") continue;
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

interface OpenLoopItem {
  text: string;
  /** null = 时刻不可解析（按活跃算）。 */
  ms: number | null;
  /** 原始顺序，仅用于确定性同分裁决。 */
  index: number;
}

function normalizeRows(rows: ReadonlyArray<OpenLoopRow | null | undefined> | null | undefined): OpenLoopItem[] {
  const out: OpenLoopItem[] = [];
  for (const row of rows ?? []) {
    const text = oneLine(row?.content);
    if (text === "") continue;
    out.push({ text, ms: activityMsOf(row), index: out.length });
  }
  return out;
}

/** 旧口径（fail-open 用）：不判时效，原顺序前 max 条。 */
export function plainOpenLoops(
  rows: ReadonlyArray<OpenLoopRow | null | undefined> | null | undefined,
  max: number,
): string[] {
  const cap = Math.max(0, Math.floor(max));
  if (cap === 0) return [];
  return normalizeRows(rows)
    .slice(0, cap)
    .map((item) => item.text);
}

/**
 * 挑这一轮尾巴要念的未完事。
 *
 * 活跃组：时刻可解析且距今 <= activeDays 的行（含未来时刻，负差也算在窗内），按原顺序取至多 max 条；
 * 时刻不可解析的行同样进活跃组（宁多提，不误杀）。
 * 陈旧组：时刻可解析且距今 > activeDays 的行。仅当本轮原话与它共享至少一个中文二字词时，
 * 取至多 1 条（共同词多者优先 → 更近的旧事优先 → 原顺序），否则一条都不提。
 *
 * 陈旧那条放哪：**有空位就追加，没空位就替掉末位**。稳态下活跃组几乎总满 max 条，
 * 若只追加，它会被 renderSoulTurnState 的 slice 静默切掉——这个能力在真实数据上将永不触发，
 * 只剩用例里活。用户这一轮自己提起了那件旧事，切题压过最旧的那条眼前事，所以替位是对的。
 *
 * 不写库、不改任何行的状态：陈旧只影响这一轮的注入面。
 */
export function selectOpenLoops(
  rows: ReadonlyArray<OpenLoopRow | null | undefined> | null | undefined,
  opts: SelectOpenLoopsOptions,
): string[] {
  const max = Math.max(0, Math.floor(opts.max));
  if (max === 0) return [];
  const items = normalizeRows(rows);
  if (items.length === 0) return [];

  const nowMs = Date.parse(String(opts.now ?? ""));
  // 此刻不可解析 → 判据不成立，退回旧口径（原顺序前 N 条），不猜。
  if (!Number.isFinite(nowMs)) return items.slice(0, max).map((item) => item.text);

  const windowMs = Math.max(0, Number(opts.activeDays)) * DAY_MS;
  const active: OpenLoopItem[] = [];
  const stale: OpenLoopItem[] = [];
  for (const item of items) {
    if (item.ms === null || nowMs - item.ms <= windowMs) active.push(item);
    else stale.push(item);
  }

  const activeTexts = active.slice(0, max).map((item) => item.text);
  if (stale.length === 0) return activeTexts;

  // 旧事只在被问起时提：没有本轮原话，或原话里没有中文二字词，就一条都不补。
  const focus = behaviorBigrams(opts.focusText ?? "");
  if (focus.size === 0) return activeTexts;

  let best: OpenLoopItem | null = null;
  let bestOverlap = 0;
  let bestMs = Number.NEGATIVE_INFINITY;
  for (const item of stale) {
    let overlap = 0;
    for (const word of behaviorBigrams(item.text)) if (focus.has(word)) overlap += 1;
    if (overlap === 0) continue;
    const ms = item.ms ?? Number.NEGATIVE_INFINITY;
    const better = overlap > bestOverlap || (overlap === bestOverlap && ms > bestMs);
    if (better) {
      best = item;
      bestOverlap = overlap;
      bestMs = ms;
    }
  }
  if (best === null) return activeTexts;
  // 有空位就追加；没空位就替掉末位（理由见函数头「陈旧那条放哪」）。
  const keep = Math.max(0, max - 1);
  return [...active.slice(0, keep).map((item) => item.text), best.text];
}
