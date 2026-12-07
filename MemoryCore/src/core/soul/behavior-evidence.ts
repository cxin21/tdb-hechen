/**
 * W1（ADR-0033）：每轮「你最近是怎么做的」的证据选择与格式。
 *
 * 为什么单独一个模块：这一节的内容只允许来自 soul_episodes（她自己的原话 + 时刻 + 场合），
 * 不含任何轴数值、档位或综合结论（用户 m01467：注入面只给数据与时点）。
 * 选择规则必须是纯函数且确定性排序，否则同一轮两次装配会给出不同的历史，
 * 模型读到的「她最近怎么做」就跟掷骰子一样。
 */
import { KIND_ZH } from "./episode.js";
import type { SoulEpisode } from "./types.js";

/** 每轮最多几条（再多就变成流水账，模型反而抓不住重点）。 */
export const BEHAVIOR_MAX_ROWS = 6;
/** 整节硬上限（含行首符号与时刻），超出丢尾行、不切半句。 */
export const BEHAVIOR_MAX_CHARS = 600;
/** 只看最近这些天的事件：更早的行为已经由人格卡与叙事承担。 */
export const BEHAVIOR_WINDOW_DAYS = 14;
/** 单条引文上限：保留判断的骨架，砍掉复述上下文的长尾。 */
export const BEHAVIOR_QUOTE_MAX_CHARS = 100;

export interface SoulBehaviorRow {
  /** 事件时刻（ISO）。 */
  at: string;
  /** 场合标签（KIND_ZH 的展示词，如「纠正」「拍板」）。 */
  kindLabel: string;
  /** 她那句原话（压成单行、去行尾标点、截断）。 */
  quote: string;
}

/** 原话压成一行：连续空白折叠、去行尾标点、超长截断。空串表示这条不可用。 */
export function behaviorQuote(raw: string | null | undefined): string {
  const text = String(raw ?? "").replace(/\s+/gu, " ").trim();
  if (text === "") return "";
  const stripped = text.replace(/[，,。.；;、\s]+$/u, "");
  const out = stripped === "" ? text : stripped;
  return out.length > BEHAVIOR_QUOTE_MAX_CHARS ? out.slice(0, BEHAVIOR_QUOTE_MAX_CHARS) : out;
}

/**
 * 时刻只留 MM-DD HH:mm，**按本机本地时区**（解析失败返回空串）。
 *
 * 为什么不能直接切字符串：`soul_episodes.at` 由 `new Date(t).toISOString()` 写入，是 UTC 时钟。
 * 直接切前 16 位会把 09:20Z 印成「09:20」，对 +08 的读者整体偏 8 小时（她「今天早上」做的事
 * 会被读成「昨天半夜」）。这里按本地时区渲染，与日志、面板同一口径。
 */
export function behaviorStamp(at: string | null | undefined): string {
  const ms = Date.parse(String(at ?? ""));
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms);
  const p = (n: number): string => String(n).padStart(2, "0");
  return p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
}

/** 中文二字词集合（用于「这轮在聊什么」与行为的确定性比对，不做分词依赖）。 */
export function behaviorBigrams(text: string | null | undefined): Set<string> {
  const out = new Set<string>();
  const segments = String(text ?? "").replace(/[^\u4e00-\u9fa5]+/gu, " ").split(/\s+/u);
  for (const seg of segments) {
    for (let i = 0; i + 1 < seg.length; i += 1) out.add(seg.slice(i, i + 2));
  }
  return out;
}

function overlapOf(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let n = 0;
  for (const token of a) if (b.has(token)) n += 1;
  return n;
}

/**
 * 选这一轮要注入的行为事实。
 *
 * 过滤：未归档、时刻可解析且不晚于 now、落在窗口内、她确实说过话（agentStanceFull 或
 * agentStance）、且当时对方也在说（userStance 非空——只有她独白的行不算「她怎么对人」）。
 * 排序：与本轮话题的二字词交集降序 → 时刻降序 → episodeId 升序（完全确定性）。
 * 同一句原话只留一次（不同事件复述同一句话没有额外信息）。
 */
export function selectBehaviorRows(
  episodes: ReadonlyArray<SoulEpisode>,
  opts: { now: string; focusText?: string; limit?: number; windowDays?: number },
): SoulBehaviorRow[] {
  const nowMs = Date.parse(opts.now);
  if (!Number.isFinite(nowMs)) return [];
  const limit = Math.max(1, Math.min(opts.limit ?? BEHAVIOR_MAX_ROWS, BEHAVIOR_MAX_ROWS));
  const windowMs = Math.max(1, opts.windowDays ?? BEHAVIOR_WINDOW_DAYS) * 86_400_000;
  const focus = behaviorBigrams(opts.focusText ?? "");
  const scored: Array<{ row: SoulBehaviorRow; focusHits: number; ms: number; id: string }> = [];
  const seen = new Set<string>();
  for (const ep of episodes) {
    if (ep.archivedAt) continue;
    const atMs = Date.parse(String(ep.at ?? ""));
    if (!Number.isFinite(atMs)) continue;
    if (atMs > nowMs || nowMs - atMs > windowMs) continue;
    const quote = behaviorQuote(ep.agentStanceFull || ep.agentStance);
    if (quote === "") continue;
    if (behaviorQuote(ep.userStance) === "") continue;
    if (seen.has(quote)) continue;
    seen.add(quote);
    const haystack = quote + " " + String(ep.object ?? "");
    scored.push({
      row: { at: String(ep.at ?? ""), kindLabel: KIND_ZH[ep.kind] ?? "日常", quote },
      focusHits: focus.size === 0 ? 0 : overlapOf(focus, behaviorBigrams(haystack)),
      ms: atMs,
      id: String(ep.episodeId ?? ""),
    });
  }
  scored.sort((x, y) => y.focusHits - x.focusHits || y.ms - x.ms || x.id.localeCompare(y.id));
  return scored.slice(0, limit).map((s) => s.row);
}
