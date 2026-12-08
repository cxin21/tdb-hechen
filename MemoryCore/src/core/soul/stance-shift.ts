/**
 * 立场变化（改口）：只认「同一 object + 后一条带明确改口标记」，把前后两条逐字原话并置成一行。
 *
 * 为什么只认标记：同一 object 下两句不同不等于改口——可能是补充、是不同侧面、是换了说法。
 * 注入面只给数据与时点（用户 m01467），所以这里不做极性判定，也不写「自相矛盾」这类判词：
 * 两句原话摆在一起，改没改、改成什么，由模型自己读。
 *
 * 为什么要求 object 逐字相等：二字词交集（behaviorBigrams）会把「召回精度」与「召回延迟」并成一类，
 * 而这两件事的立场根本不必一致；宁可漏，不可错并（判据 C2）。
 *
 * 写侧不新建表：事件行（soul_episodes.object / agentStanceFull / userStance / at）本来就落库，
 * 这里只做读侧选择与渲染。因此幂等键（object + 两条原话）里不含 now——跑几轮都是同一行。
 */
import { isAffectAnchor } from "./emotion.js";
import { topicOf } from "./topic-phrase.js";
import type { SoulEpisode } from "./types.js";
import { behaviorStamp } from "./behavior-evidence.js";

/** 一轮最多念一条：改口是低频事实，堆三行会把每条都稀释掉。 */
export const STANCE_SHIFT_MAX_LINES = 1;
/** 只看近 90 天：更早的改口已经被后来的事件覆盖，念出来是旧账。 */
export const STANCE_SHIFT_WINDOW_DAYS = 90;
export const STANCE_LINE_MAX_CHARS = 240;
export const STANCE_QUOTE_MAX_CHARS = 80;
export const STANCE_OBJECT_MAX_CHARS = 48;

/**
 * 改口标记（闭集，确定性）：只有这些话说明「我换了看法」。
 * 「不过」「其实」「换个角度」不算——它们是转折与补充，不宣称自己推翻了先前。
 */
export const STANCE_RETRACT_MARKERS = [
  "改主意",
  "改了主意",
  "不再这么看",
  "现在不这么想",
  "收回",
  "说错了",
  "不这么干了",
  "之前说的不算",
] as const;

export type StanceSide = "agent" | "user";

export interface StanceShift {
  /** 事件对象（逐字来自 soul_episodes.object，≤48 字）。 */
  object: string;
  /** agent = 我自己的前后；user = 他（用户）的前后。同一行绝不混两侧。 */
  side: StanceSide;
  atA: string;
  quoteA: string;
  atB: string;
  quoteB: string;
}

export interface SelectStanceShiftsOptions {
  now: string;
  limit?: number;
  windowDays?: number;
}

function oneLine(text: string): string {
  return String(text ?? "").replace(/\s+/gu, " ").trim();
}

function clipQuote(raw: string | null | undefined): string {
  const text = oneLine(raw ?? "").replace(/[，,。.；;、]+$/u, "");
  return text.length > STANCE_QUOTE_MAX_CHARS ? text.slice(0, STANCE_QUOTE_MAX_CHARS) : text;
}

/** 后一句话里有没有明确改口标记。 */
export function hasRetraction(text: string): boolean {
  const line = oneLine(text);
  if (line === "") return false;
  return STANCE_RETRACT_MARKERS.some((marker) => line.includes(marker));
}

interface StanceEntry {
  side: StanceSide;
  object: string;
  at: string;
  atMs: number;
  quote: string;
  episodeId: string;
}

function collectEntries(episodes: ReadonlyArray<SoulEpisode>): StanceEntry[] {
  const out: StanceEntry[] = [];
  for (const episode of episodes) {
    if (!episode || episode.archivedAt) continue;
    const object = oneLine(episode.object ?? "").slice(0, STANCE_OBJECT_MAX_CHARS);
    if (object === "") continue;
    const at = String(episode.at ?? "");
    const atMs = Date.parse(at);
    if (!Number.isFinite(atMs)) continue;
    const sides: Array<{ side: StanceSide; raw: string | undefined }> = [
      { side: "agent", raw: episode.agentStanceFull ?? episode.agentStance },
      { side: "user", raw: episode.userStance },
    ];
    for (const { side, raw } of sides) {
      const quote = clipQuote(raw);
      if (quote === "") continue;
      // 对象是闭集语义锚（被当面指出不对 / 他对我的信任…）时，配对键改用「这句话说的是哪件事」
      // （ADR-0055 短指称）：锚是情境不是话题，拿它当键，「部署窗口你搞错了」与「部署窗口我说错了」
      // 永远不在一组——改口能力在生产里配不上。非锚对象（召回精度…）本身即话题，仍按对象配对。
      const anchor = isAffectAnchor(object);
      const topical = anchor ? topicOf(quote) : "";
      out.push({ side, object: topical !== "" ? topical : object, at, atMs, quote, episodeId: String(episode.episodeId ?? "") });
    }
  }
  return out;
}

/**
 * 选出「同一 object、同一侧、后一条带改口标记、与前一条原话不同」的前后对。
 * 纯函数：不写库、不改状态、不含 now 以外的输入。
 */
export function selectStanceShifts(
  episodes: ReadonlyArray<SoulEpisode>,
  opts: SelectStanceShiftsOptions,
): StanceShift[] {
  const nowMs = Date.parse(opts.now);
  if (!Number.isFinite(nowMs)) return [];
  const windowDays = opts.windowDays ?? STANCE_SHIFT_WINDOW_DAYS;
  const limit = Math.max(0, opts.limit ?? STANCE_SHIFT_MAX_LINES);
  if (limit === 0) return [];

  const groups = new Map<string, StanceEntry[]>();
  for (const entry of collectEntries(episodes)) {
    const key = entry.side + "|" + entry.object;
    const bucket = groups.get(key);
    if (bucket === undefined) groups.set(key, [entry]);
    else bucket.push(entry);
  }

  const found: StanceShift[] = [];
  const seen = new Set<string>();
  for (const bucket of groups.values()) {
    bucket.sort((a, b) => a.atMs - b.atMs || (a.episodeId < b.episodeId ? -1 : a.episodeId > b.episodeId ? 1 : 0));
    for (let i = 1; i < bucket.length; i += 1) {
      const later = bucket[i];
      if (later.atMs > nowMs) continue; // 未来时刻不提前念（判据 H 系列同款）
      if (nowMs - later.atMs > windowDays * 86_400_000) continue;
      if (!hasRetraction(later.quote)) continue;
      // 往回找最近一条原话不同的；完全相同的复述不是改口。
      let earlier: StanceEntry | undefined;
      for (let j = i - 1; j >= 0; j -= 1) {
        if (bucket[j].quote !== later.quote) {
          earlier = bucket[j];
          break;
        }
      }
      if (earlier === undefined) continue;
      const dedupeKey = later.object + "|" + earlier.quote + "|" + later.quote;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      found.push({
        object: later.object,
        side: later.side,
        atA: earlier.at,
        quoteA: earlier.quote,
        atB: later.at,
        quoteB: later.quote,
      });
    }
  }

  found.sort(
    (a, b) =>
      Date.parse(b.atB) - Date.parse(a.atB) ||
      (a.object < b.object ? -1 : a.object > b.object ? 1 : 0) ||
      (a.quoteA < b.quoteA ? -1 : a.quoteA > b.quoteA ? 1 : 0),
  );
  return found.slice(0, limit);
}

/** 单行：- 关于「obj」：MM-DD HH:mm 「前一句」 → MM-DD HH:mm 「后一句」。时区与行为段一致（本机本地）。 */
export function renderStanceLine(shift: StanceShift): string {
  const stampA = behaviorStamp(shift.atA);
  const stampB = behaviorStamp(shift.atB);
  if (stampA === "" || stampB === "") return "";
  const line = oneLine(
    "- 关于「" + shift.object + "」：" + stampA + " 「" + shift.quoteA + "」 → " + stampB + " 「" + shift.quoteB + "」",
  );
  return line.length > STANCE_LINE_MAX_CHARS ? "" : line;
}

/** 便捷入口：读侧拿整批事件，直接得到「该念的那一行」（没有就是空串）。 */
export function stanceShiftLine(
  episodes: ReadonlyArray<SoulEpisode>,
  opts: SelectStanceShiftsOptions,
): string {
  const shifts = selectStanceShifts(episodes, opts);
  const shift = shifts[0];
  return shift === undefined ? "" : renderStanceLine(shift);
}
