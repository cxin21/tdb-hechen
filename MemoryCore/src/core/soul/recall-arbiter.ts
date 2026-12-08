/**
 * 回顾仲裁（recall arbiter）：一轮只浮现一件相关的事。
 *
 * 为什么需要它（ADR-0052）：
 * - 到 ADR-0051 为止，尾巴里并列着三条「回顾类」事实行：改口、重复、被说服。
 *   每条都各自成立，但一起念出来就变成背诵——人不会一轮之内把这三种旧事全摊开。
 * - 更糟的是它们互相没有关系：三条各按自己的窗口与标记选出来，可能指向三件毫不相干的事，
 *   而模型只能都读一遍，等于把选择权推给下游。
 * - 真正像人的做法是**先选一件**：这一轮话题提到什么，就想起与之相关的那一件；
 *   话题没提，就不提——不看话题就念旧事不叫回想，叫复读。
 *
 * 只做排序与取舍，不改任何模块的内部判据：改口/重复/被说服各自仍然自己决定「什么算数」，
 * 这里只回答「同时有几条都算数时，念哪一条」。
 */
import { behaviorBigrams } from "./behavior-evidence.js";

/** 一轮最多念几条回顾行（硬上限，不做参数化）。 */
/** 一轮最多念几条：回想不是清单。 */
export const RECALL_MAX_LINES = 1;
/** 仲裁前每条腿取几条候选：选择器的 limit 是「念几条」，在仲裁前截断会把话题更贴的那条挤掉。 */
export const RECALL_CANDIDATES = 5;

/** 话题太短（「嗯」「好」）时不做回顾：两个字以下是附和，不是话题。 */
export const RECALL_MIN_FOCUS_CHARS = 2;

/** 三种回顾各自的身份。排序的最后一层用它，保证同等条件下的结果确定。 */
export type RecallKind = "stance" | "recurrence" | "persuasion" | "missed";

export interface RecallCandidate {
  kind: RecallKind;
  /** 这件事的对象（逐字来自 soul_episodes.object）——话题相关度只在它上面算。 */
  object: string;
  /** 这件事最近一次的时刻（ISO）；用于同等相关度下的先后。 */
  at: string;
  /** 已渲染好的整行。 */
  line: string;
}

export interface ArbitrateRecallOptions {
  /** 本轮用户原话（或当前焦点文本）。 */
  focusText: string;
  /** 现在；缺省不做「未来时刻」过滤的兜底，仍会用来做新近排序。 */
  now?: string;
}

/** 相关度与时刻全同时的定序（固定，不靠传入顺序）：改口 → 重复 → 被说服 → 欠着的回答。 */
const KIND_ORDER: Record<RecallKind, number> = { stance: 0, recurrence: 1, persuasion: 2, missed: 3 };

function overlapCount(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const item of a) if (b.has(item)) n += 1;
  return n;
}

/**
 * 从若干候选里选一条；选不出来返回空串。
 *
 * 规则（全部可机检）：
 * 1. 话题词一个都不沾 → 不念（宁可沉默，也不复读）。
 * 2. 沾得多的优先（object 上的二字词重合数）。
 * 3. 同等相关度：更近的优先（at 降序）。
 * 4. 同等相关度与时刻：改口 → 重复 → 被说服（顺序固定，不靠传入顺序）。
 * 5. 输出永远 ≤ 1 条。
 */
export function arbitrateRecall(
  candidates: readonly RecallCandidate[],
  opts: ArbitrateRecallOptions,
): string {
  const focusText = String(opts.focusText ?? "").trim();
  if ([...focusText].length < RECALL_MIN_FOCUS_CHARS) return "";
  const focus = behaviorBigrams(focusText);
  if (focus.size === 0) return "";

  type Scored = { cand: RecallCandidate; hits: number; ms: number };
  const scored: Scored[] = [];
  for (const cand of candidates) {
    const line = String(cand?.line ?? "").trim();
    const object = String(cand?.object ?? "").trim();
    if (line === "" || object === "") continue;
    const hits = overlapCount(focus, behaviorBigrams(object));
    if (hits <= 0) continue;
    const ms = Date.parse(String(cand.at ?? ""));
    // 时刻不可解析不是「丢掉这条」，而是「它排最后」：模块自己的判据（改口/重复/被说服）
    // 已经保证候选成立，仲裁只做取舍，不该因为一个坏时刻让整条事实消失。
    const sortMs = Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
    scored.push({ cand, hits, ms: sortMs });
  }
  if (scored.length === 0) return "";
  scored.sort(
    (x, y) =>
      y.hits - x.hits ||
      y.ms - x.ms ||
      KIND_ORDER[x.cand.kind] - KIND_ORDER[y.cand.kind] ||
      x.cand.object.localeCompare(y.cand.object),
  );
  return scored.slice(0, RECALL_MAX_LINES)[0].cand.line;
}
