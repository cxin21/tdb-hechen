/**
 * 重复（recurrence）：同一件事第 N 回了。
 *
 * 为什么要有这一层（ADR-0049）：
 * - 改口（ADR-0046）看的是「同一件事上前后不同」；它读不出「同一件事反复发生」。
 *   人判断一个人靠这两条腿一起走：说法变了没有，事情是不是又一次。
 * - 这一层只数次数、只列日期与原话，不写「你总是」「屡教不改」——那是结论，
 *   结论只会盖掉模型手里那串日期（铁律：注入面只给数据与时点）。
 * - 与行为段/改口段同口径：纯函数、无写库、时区只有一种（本地 MM-DD HH:mm）。
 *
 * 分组键取 object + kind：同一句话落在不同种类里（闲聊 vs 事故）不是同一件事，
 * 混在一起数出来的「第 N 回」是假的。
 */

/** 只看最近多少天内的重复：更早的属于另一个阶段的自己。 */
export const RECUR_WINDOW_DAYS = 90;
/** 至少几次才叫重复：两次不足以让人形成预期。 */
export const RECUR_MIN_COUNT = 3;
/** 一次最多念几条：重复不是清单。 */
export const RECUR_MAX_LINES = 1;
/** 单行宽度上限。 */
export const RECUR_LINE_MAX_CHARS = 180;
/** object 最多留多少字（超出截断，行里只留能认出来的那截）。 */
export const RECUR_OBJECT_MAX_CHARS = 32;

/** 结构化的最小输入：只要这几列，便于单测直接造事件。 */
import { isAffectAnchor } from "./emotion.js";
import { topicOf } from "./topic-phrase.js";

export interface RecurrenceEpisodeLike {
  episodeId?: unknown;
  at?: unknown;
  kind?: unknown;
  object?: unknown;
  userStance?: unknown;
  agentStance?: unknown;
}

export interface RecurrenceRow {
  object: string;
  kind: string;
  /** 窗口内命中次数（>= minCount）。 */
  count: number;
  /** 升序时刻（ISO 原文）。 */
  ats: string[];
  /** 最后一次的时刻，用于排序与「这次」。 */
  lastAt: string;
}

export interface SelectRecurrenceOptions {
  now: string;
  windowDays?: number;
  minCount?: number;
  limit?: number;
}

function localMonthDay(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms + 8 * 3600_000);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/**
 * 挑出窗口内重复出现的事。
 *
 * 条件：at 可解析且不晚于 now；年龄 <= windowDays；object 去空白后非空；
 * 同一 (object, kind) 的命中数 >= minCount。
 * 排序：次数多的在前 → 最近一次更新的在前 → object 字典序（同输入同输出）。
 */
export function selectRecurrences(
  episodes: readonly RecurrenceEpisodeLike[],
  opts: SelectRecurrenceOptions,
): RecurrenceRow[] {
  const nowMs = Date.parse(String(opts.now ?? ""));
  if (!Number.isFinite(nowMs)) return [];
  const windowMs = Math.max(1, Number(opts.windowDays ?? RECUR_WINDOW_DAYS)) * 86_400_000;
  const minCount = Math.max(2, Math.floor(Number(opts.minCount ?? RECUR_MIN_COUNT)));
  const limit = Math.max(0, Math.floor(Number(opts.limit ?? RECUR_MAX_LINES)));
  const groups = new Map<string, { object: string; kind: string; hits: { ms: number; at: string }[] }>();
  for (const ep of episodes) {
    const object = String(ep?.object ?? "").trim();
    if (object === "") continue;
    // 对象是闭集语义锚（被当面指出不对…）时改按「这件事是什么」配对：锚是情境不是话题，
    // 拿它分组会把所有被指错的抱怨并成一件、又把同一件事的两次说法拆开（与改口同款，ADR-0055）。
    const pairing = isAffectAnchor(object)
      ? topicOf(String(ep?.userStance ?? "") + " " + String(ep?.agentStance ?? ""))
      : object;
    if (pairing === "") continue;
    const at = String(ep?.at ?? "").trim();
    const ms = Date.parse(at);
    if (!Number.isFinite(ms) || ms > nowMs) continue;
    if (nowMs - ms > windowMs) continue;
    const kind = String(ep?.kind ?? "").trim() || "work";
    const key = pairing + "\u0000" + kind;
    const bucket = groups.get(key) ?? { object: pairing, kind, hits: [] };
    bucket.hits.push({ ms, at });
    groups.set(key, bucket);
  }
  const rows: RecurrenceRow[] = [];
  for (const bucket of groups.values()) {
    if (bucket.hits.length < minCount) continue;
    bucket.hits.sort((a, b) => a.ms - b.ms);
    rows.push({
      object: bucket.object,
      kind: bucket.kind,
      count: bucket.hits.length,
      ats: bucket.hits.map((h) => h.at),
      lastAt: bucket.hits[bucket.hits.length - 1].at,
    });
  }
  rows.sort(
    (a, b) =>
      b.count - a.count ||
      Date.parse(b.lastAt) - Date.parse(a.lastAt) ||
      (a.object < b.object ? -1 : a.object > b.object ? 1 : 0),
  );
  return rows.slice(0, limit);
}

/** 日期串超过 6 个就只留头两个与末三个：行要能读，不要变成日志。 */
function stampList(ats: readonly string[]): string {
  const days = ats.map(localMonthDay).filter((d) => d !== "");
  if (days.length <= 6) return days.join("、");
  return [...days.slice(0, 2), "…", ...days.slice(-3)].join("、");
}

/** 「- 「召回精度」这次是第 4 回：11-02、11-18、11-29、12-06」。 */
export function renderRecurrenceLine(row: RecurrenceRow): string {
  const object =
    row.object.length > RECUR_OBJECT_MAX_CHARS
      ? row.object.slice(0, RECUR_OBJECT_MAX_CHARS - 1) + "…"
      : row.object;
  const head = `- 「${object}」这次是第 ${row.count} 回：`;
  const body = stampList(row.ats);
  const line = head + body;
  return line.length > RECUR_LINE_MAX_CHARS ? line.slice(0, RECUR_LINE_MAX_CHARS - 1) + "…" : line;
}

/** 读面 → 注入行（纯函数：没有重复就返回空数组）。 */
export function recurrenceLines(
  episodes: readonly RecurrenceEpisodeLike[],
  opts: SelectRecurrenceOptions,
): string[] {
  return selectRecurrences(episodes, opts).map(renderRecurrenceLine);
}
