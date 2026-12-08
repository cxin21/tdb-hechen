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
/**
 * 显著性半衰期（天）：强度按指数衰减，5 天减半（τ = 5/ln2 ≈ 7.2 天）。
 *
 * 为什么不是纯新近：人记得久的是「当时多重」，不是「最后一次是什么时候」。
 * 半衰期取天的量级而不是小时：行为段的窗口是 14 天，小时级半衰期会让 3 天前的事
 * 与 12 天前的事在排序上没有区别（都趋近 0），等于换了个名目的新近排序。
 */
export const BEHAVIOR_DECAY_HALF_LIFE_DAYS = 5;
/**
 * 强度下限：情绪强度为 0 的事也会淡，但不该一出生就归零（留一次性语气的底）。
 *
 * 为什么是 0.06 而不是 0.15（research-salience 实测换算 + 本仓库复核）：
 * 下限同时决定「刚发生的琐事」的稳态分。取 0.15 时，5 小时前的顺手日志 ≈ 0.150，
 * 而 12 天前强度 0.95 的事故 = 0.95×0.5^2.4 ≈ 0.180——只差 1.2 倍，排序几乎靠新近撑；
 * 取 0.06 后同一对变成 ≈0.060 vs 0.180（3 倍），「当时多重」才真的压住「最近多碎」。
 */
export const BEHAVIOR_INTENSITY_FLOOR = 0.06;
/**
 * 遗忘下限：衰减后强度低于此值就不进注入面（窗口内的「淡忘」）。
 *
 * 0.01 是按「强度下限 0.06 + 14 天窗口」算出来的：强度 0 的琐事在 14 天处 ≈ 0.0086（淡出），
 * 6 天处 ≈ 0.026（留着），12 天 + 0.95 的事故 ≈ 0.18（留着）。
 * 取 0.03 会把 6 天前强度 0 的正常事件也筛掉——那不是淡忘，是把窗口砍短了。
 */
export const BEHAVIOR_SALIENCE_MIN = 0.01;
/**
 * 情绪一致性（ADR-0050）：此刻情绪越强，越先想起同向的事。
 * 人的记忆不是中性检索——低落时先浮上来的是当时也难受的那几件（mood-congruent recall）。
 * 只调排序权重，不改行内容；分数绝不进注入面。
 */
export const BEHAVIOR_MOOD_CONGRUENCE_GAIN = 0.5;
/** 情绪绝对值低于这个门就当作没情绪，不做同向偏置（否则一点点起伏就重排全部）。 */
export const BEHAVIOR_MOOD_MIN_ABS = 0.4;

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

/**
 * 显著性 = 强度 × 指数衰减（半衰期 BEHAVIOR_DECAY_HALF_LIFE_DAYS）。
 * 只用于**排序与淡忘**，绝不进注入面：提示词里没有分数，只有原话与时点（m01467）。
 * 未来时刻或不可解析返回 0（调用方另有过滤，这里再兜一次）。
 */
export function behaviorStrength(
  at: string | null | undefined,
  intensity: number | null | undefined,
  now: string,
  halfLifeDays: number = BEHAVIOR_DECAY_HALF_LIFE_DAYS,
): number {
  const atMs = Date.parse(String(at ?? ""));
  const nowMs = Date.parse(String(now ?? ""));
  if (!Number.isFinite(atMs) || !Number.isFinite(nowMs)) return 0;
  const days = (nowMs - atMs) / 86_400_000;
  if (days < 0) return 0;
  const raw = Number(intensity);
  const base = Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 0;
  const salience = Math.max(base, BEHAVIOR_INTENSITY_FLOOR);
  const life = halfLifeDays > 0 ? halfLifeDays : BEHAVIOR_DECAY_HALF_LIFE_DAYS;
  return salience * Math.pow(0.5, days / life);
}

/**
 * 同向增益：`1 + gain × max(0, 当时情绪 × 此刻情绪)`。
 * 只有同向才加分（异向不加也不减——不做「排斥」，那会把记忆扭曲成反着来）；
 * 此刻情绪不到门就返回 1（完全中性）。
 */
export function behaviorMoodBoost(
  episodeValence: number | null | undefined,
  moodValence: number | null | undefined,
  gain: number = BEHAVIOR_MOOD_CONGRUENCE_GAIN,
): number {
  const mood = Number(moodValence);
  const ep = Number(episodeValence);
  if (!Number.isFinite(mood) || !Number.isFinite(ep)) return 1;
  if (Math.abs(mood) < BEHAVIOR_MOOD_MIN_ABS) return 1;
  // 同向 = 两个情绪值同号；直接取乘积，避免正负两段各算一次（重复计分会把增益放大一倍）。
  const same = Math.max(0, Math.max(-1, Math.min(1, mood)) * Math.max(-1, Math.min(1, ep)));
  const extra = Math.min(1, same) * Math.max(0, gain);
  return 1 + extra;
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
  opts: { now: string; focusText?: string; limit?: number; windowDays?: number; moodValence?: number },
): SoulBehaviorRow[] {
  const nowMs = Date.parse(opts.now);
  if (!Number.isFinite(nowMs)) return [];
  const limit = Math.max(1, Math.min(opts.limit ?? BEHAVIOR_MAX_ROWS, BEHAVIOR_MAX_ROWS));
  const windowMs = Math.max(1, opts.windowDays ?? BEHAVIOR_WINDOW_DAYS) * 86_400_000;
  const focus = behaviorBigrams(opts.focusText ?? "");
  const scored: Array<{ row: SoulBehaviorRow; focusHits: number; strength: number; ms: number; id: string }> = [];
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
    // 淡忘：窗口内也会被强度衰减筛掉——这是「记得住」与「忘得掉」同一套参数。
    const strength = behaviorStrength(ep.at, ep.intensity, opts.now);
    if (strength < BEHAVIOR_SALIENCE_MIN) continue;
    // 情绪一致性只乘在排序权重上：同向的事在这一刻更容易被想起来（ADR-0050）。
    const weighted = strength * behaviorMoodBoost(ep.valence, opts.moodValence);
    scored.push({
      row: { at: String(ep.at ?? ""), kindLabel: KIND_ZH[ep.kind] ?? "日常", quote },
      focusHits: focus.size === 0 ? 0 : overlapOf(focus, behaviorBigrams(haystack)),
      strength: weighted,
      ms: atMs,
      id: String(ep.episodeId ?? ""),
    });
  }
  // 话题相关度 > 显著性（强度×衰减）> 新近 > id：相关度仍是最硬的一层（话题门 ADR-0037 同口径），
  // 显著性只在同一相关度里决定谁先被念到——旧的强事件压过新的琐事，纯粹新近排序做不到这点。
  scored.sort(
    (x, y) =>
      y.focusHits - x.focusHits ||
      y.strength - x.strength ||
      y.ms - x.ms ||
      x.id.localeCompare(y.id),
  );
  return scored.slice(0, limit).map((s) => s.row);
}
