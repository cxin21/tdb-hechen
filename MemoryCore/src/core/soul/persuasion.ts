/**
 * 被说服（persuasion）：同一件事上，对方先不同意、后来她被说通了。
 *
 * 为什么值得单独一层（ADR-0051）：
 * - 改口（ADR-0046）看的是「她自己前后不同」，重复（ADR-0049）看的是「事情第几回」。
 *   两者都不回答：**上一次是什么话把她讲通的**。人靠这个记住「跟他讲道理要有数据」这类经验，
 *   否则下次还会用同一种无效说法再讲一遍。
 * - 只并置两段原话与两个时刻，不给「你被说服了」这种结论；通不通由模型自己读。
 * - 极性靠写侧闭集标记判（反对词 / 接受词），不做概率判定——标记不在闭集里就不算，宁缺勿滥。
 *
 * 与 stance-shift 的区别：那条的判定轴是「同一侧（agent 自己）前后变」，
 * 这条的判定轴是「对方→她」的跨侧影响，所以标记表、分组、排序都不同，不能合并成一个函数。
 */
import { isAffectAnchor } from "./emotion.js";
import { topicOf } from "./topic-phrase.js";

/** 只看最近多少天内的说服事件。 */
export const PERSUASION_WINDOW_DAYS = 90;
/** 一次最多念几条。 */
export const PERSUASION_MAX_LINES = 1;
/** 单行宽度上限。 */
export const PERSUASION_LINE_MAX_CHARS = 260;
/** 单段原话最多留多少字。 */
export const PERSUASION_QUOTE_MAX_CHARS = 60;
/** object 最多留多少字。 */
export const PERSUASION_OBJECT_MAX_CHARS = 32;

/** 对方的反对标记（闭集）：只认明确说不，不从语气里猜。 */
export const PERSUASION_OBJECTION_MARKERS = [
  "不行",
  "不对",
  "不同意",
  "不认同",
  "没必要",
  "有问题",
  "反对",
  "别这么",
  "不该",
] as const;

/** 她的接受标记（闭集）：只认明确认下来，不认「嗯」「好」这种口头附和。 */
export const PERSUASION_ACCEPT_MARKERS = [
  "你说得对",
  "你说对了",
  "有道理",
  "按你说的",
  "你对了",
  "我改",
  "确实该",
  "接受",
  "改成你说的",
] as const;

export interface PersuasionEpisodeLike {
  episodeId?: unknown;
  at?: unknown;
  object?: unknown;
  userStance?: unknown;
  agentStance?: unknown;
  agentStanceFull?: unknown;
}

export interface PersuasionShift {
  object: string;
  objectionQuote: string;
  objectionAt: string;
  acceptQuote: string;
  acceptAt: string;
}

export interface SelectPersuasionOptions {
  now: string;
  windowDays?: number;
  limit?: number;
}

function hasMarker(text: string, markers: readonly string[]): boolean {
  return markers.some((m) => text.includes(m));
}

/** 原话裁到限定长度（不切词中间的空格垃圾，直接按字截）。 */
function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}

function localStamp(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms + 8 * 3600_000);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/**
 * 找「反对 → 接受」的跨侧配对。
 *
 * 条件：same object 逐字相等；object 非空；两段原话都非空；
 * 反对来自 userStance 且带闭集反对词；接受来自 agentStance 且带闭集接受词；
 * 接受时刻晚于反对时刻；两者都在窗口内且不晚于 now；两段原话不得逐字相同。
 * 去重键 object|objectionQuote|acceptQuote（不含 now，保证幂等）；排序按接受时刻降序。
 */
export function selectPersuasion(
  episodes: readonly PersuasionEpisodeLike[],
  opts: SelectPersuasionOptions,
): PersuasionShift[] {
  const nowMs = Date.parse(String(opts.now ?? ""));
  if (!Number.isFinite(nowMs)) return [];
  const windowMs = Math.max(1, Number(opts.windowDays ?? PERSUASION_WINDOW_DAYS)) * 86_400_000;
  const limit = Math.max(0, Math.floor(Number(opts.limit ?? PERSUASION_MAX_LINES)));

  type Item = { object: string; at: string; ms: number; user: string; agent: string };
  const byObject = new Map<string, Item[]>();
  for (const ep of episodes) {
    const rawObject = String(ep?.object ?? "").trim();
    if (rawObject === "") continue;
    // 闭集语义锚当对象时，配对键改用「这件事是什么」（ADR-0055）：锚是情境，
    // 用它配对会把两件事的说服史并成一件，也让同一件事的两次说法配不上。
    const object = isAffectAnchor(rawObject) ? topicOf(String(ep?.userStance ?? "")) : rawObject;
    if (object === "") continue;
    const at = String(ep?.at ?? "").trim();
    const ms = Date.parse(at);
    if (!Number.isFinite(ms) || ms > nowMs) continue;
    if (nowMs - ms > windowMs) continue;
    const item: Item = {
      object,
      at,
      ms,
      user: String(ep?.userStance ?? "").trim(),
      agent: String(ep?.agentStanceFull || ep?.agentStance || "").trim(),
    };
    const bucket = byObject.get(object) ?? [];
    bucket.push(item);
    byObject.set(object, bucket);
  }

  const out: PersuasionShift[] = [];
  const seen = new Set<string>();
  for (const [object, items] of byObject) {
    items.sort((a, b) => a.ms - b.ms);
    for (const later of items) {
      if (later.agent === "" || !hasMarker(later.agent, PERSUASION_ACCEPT_MARKERS)) continue;
      // 找它之前最近的一条「带反对词的对方原话」：最近的才有因果可能。
      let objection: Item | null = null;
      for (const earlier of items) {
        if (earlier.ms >= later.ms) break;
        if (earlier.user === "" || !hasMarker(earlier.user, PERSUASION_OBJECTION_MARKERS)) continue;
        objection = earlier;
      }
      if (objection === null) continue;
      if (objection.user === later.agent) continue;
      const key = object + "|" + objection.user + "|" + later.agent;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        object,
        objectionQuote: objection.user,
        objectionAt: objection.at,
        acceptQuote: later.agent,
        acceptAt: later.at,
      });
    }
  }
  out.sort((a, b) => Date.parse(b.acceptAt) - Date.parse(a.acceptAt) || (a.object < b.object ? -1 : a.object > b.object ? 1 : 0));
  return out.slice(0, limit);
}

/** 「- 关于「预算」：11-20 他说「不行，这么改会炸」 → 11-22 你说「你说得对，按你说的压到两百字」」。 */
export function renderPersuasionLine(shift: PersuasionShift): string {
  const object =
    shift.object.length > PERSUASION_OBJECT_MAX_CHARS
      ? shift.object.slice(0, PERSUASION_OBJECT_MAX_CHARS - 1) + "…"
      : shift.object;
  const u = clip(shift.objectionQuote, PERSUASION_QUOTE_MAX_CHARS);
  const a = clip(shift.acceptQuote, PERSUASION_QUOTE_MAX_CHARS);
  const line = `- 关于「${object}」：${localStamp(shift.objectionAt)} 他说「${u}」 → ${localStamp(shift.acceptAt)} 你说「${a}」`;
  return line.length > PERSUASION_LINE_MAX_CHARS ? line.slice(0, PERSUASION_LINE_MAX_CHARS - 1) + "…" : line;
}

/** 读面 → 注入行（没有配对就返回空数组）。 */
export function persuasionLines(
  episodes: readonly PersuasionEpisodeLike[],
  opts: SelectPersuasionOptions,
): string[] {
  return selectPersuasion(episodes, opts).map(renderPersuasionLine);
}
