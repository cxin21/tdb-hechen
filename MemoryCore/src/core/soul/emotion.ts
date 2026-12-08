/**
 * 情绪与心境（确定性，零 LLM）。
 *
 * 三个时间尺度严格分开：
 *  - 情绪（emotion）：必须有对象，半衰期约 3h；对象丢了就只剩心境。
 *  - 心境（mood）：无对象、有基线，半衰期约 48h；注入只写「相对基线的偏离」，
 *    绝不写绝对档位（避免模型把「今天偏沉」读成「我是一个悲观的人」）。
 *  - 人格（persona）：只承接「取舍」，不承接情绪（情绪进 values 的唯一通道是
 *    同一取舍在多次情绪事件中复现）。
 *
 * 现有代码里 appraisal.ts 的 valence 是「锚标签子串命中」，mood-line 的三档是
 * 「加权均值套阈值」——都只服务召回排序。这里补的是缺失的两件事：
 * ① 情绪必须带对象与强度衰减；② 心境必须与基线比较并给出可解释原因。
 */
import { cosine, survivesProjectSwap } from "./gates.js";
import { BASELINE_EMA_ALPHA } from "./traits.js";
import type { SoulEmotionRecord, SoulEpisode, SoulMaintenanceConfig } from "./types.js";


export interface EmotionEvent {
  id: string;
  at: string;
  /** 情绪对象：「他」「memory 召回」「这次部署」——没有对象就不是情绪。 */
  object: string;
  label: string;
  valence: number;
  arousal: number;
  /** 0..1 */
  intensity: number;
  /** 支配感 0..1（PAD 第三维）；旧事件没这一列时按 0.5 读，不假装知道。 */
  dominance?: number;
  /**
   * 归因（谁造成的）：self / other / environment。写入侧只在有 appraisal 时才有值，
   * 读面缺列不伪造（undefined ≠ "other"）。
   */
  agency?: "self" | "other" | "environment";
  halfLifeHours: number;
}

/**
 * 把一条已经落库的自评读数（soul_emotions 行）还原成心境聚合用的事件。
 * 强度只取 |valence|：ADR-0032 删掉了独立的 intensity 轴，这里不重新造一个。
 */
export function emotionEventFromReading(
  rec: SoulEmotionRecord,
  cfg: Pick<SoulMaintenanceConfig, "emotionHalfLifeHours">,
): EmotionEvent {
  return {
    id: rec.episodeId,
    at: rec.at,
    object: rec.object,
    label: rec.label,
    valence: rec.valence,
    arousal: rec.arousal,
    intensity: Math.abs(rec.valence),
    halfLifeHours: cfg.emotionHalfLifeHours,
    ...(typeof rec.dominance === "number" ? { dominance: rec.dominance } : {}),
    ...(rec.agency ? { agency: rec.agency } : {}),
  };
}
export interface MoodState {
  valence: number;
  arousal: number;
  baselineValence: number;
  baselineArousal: number;
  /** 支配感：近段时间整体上「我撑不撑得住」。旧库缺这一列时读作基线 0.5。 */
  dominance?: number;
  baselineDominance?: number;
  updatedAt: string;
  sampleCount: number;
}

/**
 * 注入面心境：MoodState + 造成它的事件（去对象化后的最小三元组）。
 * 分开是刻意的——MoodState 是「现在多沉」，emotion 是「因为谁」；只有前者，
 * 模型只能说「我心情偏低」，说不出「上次因为假绿那事还没过去」。
 */
export interface SoulMoodState extends MoodState {
  emotion?: { object: string; label: string; intensity: number; at: string };
  /**
   * 情绪的混合：主情绪之外还压着哪一条（强度 ≥ 0.3 才写）。
   * 人不会一次只气一件事；只报一个标签会把「恼火里带着着急」说成「恼火」。
   */
  blend?: { label: string; intensity: number };
  /** 同一对象的复发判断。来自事件计数，不随 3 小时半衰期消失。 */
  objectStance?: string;
  /**
   * 情绪已过期、但同一对象近一周还在反复出现时的那条历史标签。
   * 只用来决定「先看哪一层」与情绪门，**不**渲染成因由——原因到期就该从注入里退场，
   * 不能因为要看注意力又把一句「正在消退」挂回去。
   */
  historyEmotion?: { object: string; label: string; at: string };
}

export interface MoodReading {
  mood: MoodState;
  /** 相对基线的偏离 */
  deltaValence: number;
  deltaArousal: number;
  /** 支配感相对基线（无该维度时为 undefined，不伪造 0）。 */
  deltaDominance?: number;
  /** 稳定短语（中文，可直接进 prompt） */
  phrase: string;
  /** 可解释原因（只来自真实情绪对象；无对象则不写原因） */
  reason?: string;
}


/** 情绪强度按半衰期衰减（返回 0..1）。半衰期取事件自带的 halfLifeHours，不查标签表。 */
export function decayedIntensity(
  event: Pick<EmotionEvent, "intensity" | "at" | "halfLifeHours">,
  now: string,
): number {
  const dtHours = (Date.parse(now) - Date.parse(event.at)) / 3_600_000;
  if (!Number.isFinite(dtHours)) return 0;
  if (dtHours <= 0) return clamp01(event.intensity);
  const effectiveHalfLife = Math.max(0.1, event.halfLifeHours);
  return clamp01(event.intensity * Math.pow(2, -dtHours / effectiveHalfLife));
}


/** 混合情绪的强度门：第二条读数衰减后仍要 ≥0.3 才配叫「带着」。 */
export const BLEND_MIN_INTENSITY = 0.3;

/**
 * W6（ADR-0038）：主情绪之外还压着哪一条。
 *
 * 读侧（renderMoodLine 的「A 里带着 B（复合名）」）早就写好，写侧却一直没人填——
 * 生产从未写出过第二条在场情绪，那段分支等于死路（违 A3）。这里给出唯一判据：
 * 同一批在场读数里，除去主标签，看衰减后最强的那条；不到门就不写键。
 *
 * 只回答「还有哪一条在」，不解释为什么，也不排序它们的因果。
 */
export function pickMoodBlend(input: {
  primaryLabel: string;
  readings: ReadonlyArray<EmotionEvent>;
  now: string;
  minIntensity?: number;
}): { label: string; intensity: number } | undefined {
  const primary = (input.primaryLabel ?? "").trim();
  if (primary === "") return undefined;
  const min = input.minIntensity ?? BLEND_MIN_INTENSITY;
  let best: { label: string; intensity: number } | undefined;
  for (const event of input.readings ?? []) {
    const label = (event.label ?? "").trim();
    if (label === "" || label === primary) continue;
    const intensity = decayedIntensity(event, input.now);
    if (!(intensity >= min)) continue;
    if (best === undefined || intensity > best.intensity) best = { label, intensity };
  }
  return best;
}
/** 强度低于这个值就当听不见了：不再作为「当下原因」注入。 */
export const EMOTION_EXPIRY_INTENSITY = 0.05;
/** 年龄超过这么多倍半衰期也当过期——强度再高也不能拿三周前的事解释今天。 */
export const EMOTION_EXPIRY_HALF_LIVES = 6;

/**
 * 情绪年龄门（2026-12-07）：超过这么多倍半衰期的读数不再作为「此刻的原因」写进注入面。
 *
 * 与 EMOTION_EXPIRY_HALF_LIVES 是同一个数、同一个判据（这里只做别名，不复制数字），
 * 也与 turn-state-assembler 判 stale 的口径同源——同一份情绪读数不能在「尾巴的原因」
 * 与「处境行的 stale」两处给出两个答案（2026-12-07 实测：220h 前的强度 0.9 仍被写成
 * 「因为「选中态」走向还不确定」，而同一份数据在处境侧已被判 stale）。
 */
export const EMOTION_LIVE_HALF_LIVES = EMOTION_EXPIRY_HALF_LIVES;

/**
 * 已删除的 MOOD_DECAY_EPSILON（Round7 A2 的按节拍阈值）留档说明。
 *
 * 旧值 0.005 与 10 分钟 tick 互相矛盾；0.0003 又让 |dev|≥0.125 时每 tick 都过门（6 tick 6 条 decay）。
 * 两次都是在「调阈值」而不是「换判据」，所以 Round12 起改用与节拍无关的三条腿。
 * 生产 88 行 mood_event 只有 2 条 decay 且都靠 4~5h 空档，正是旧阈值的形状。
 */
// Round13：MOOD_DECAY_EPSILON 已删除——判据换成 shouldRecordMoodDecay 的三条腿（越线/大幅单步/跨档），不再需要按节拍标定的常数。

/** 一次「大幅单步」衰减的差值门（Round12）：长空档下一次退掉这么多就该留痕。 */
export const MOOD_DECAY_EVENT_DELTA = 0.02;

/**
 * 衰减留痕的量化粒度（Round12 A2 复核后改写）。
 *
 * 判据换过三次，每次都是「把阈值调到能落地」而没有换判据：
 * ① 固定 0.005：10 分钟 tick 下最大单步 0.0048 < 0.005，decay 行数学上落不了账；
 * ② 按 dt 缩放的 0.0003：能落地，但 |dev| ≥ 0.125 时**每个 tick 都过门**——
 *    临时库实测 1 小时 6 个 tick 写出 6 条 decay + 6 条 regulation，与注释「不会刷屏」相反；
 * ③ 按 dt 线性放大：72h 空档要求退 0.13，真实只有 0.07，最该记的那次反而被挡。
 *
 * 结论：判据不该问「本 tick 差多少」，而该问「可见值跨档了吗」。偏离每跨过 0.01 记一条，
 * 与节拍无关（60s 与 10min 同判），一次衰减过程最多 1/MOOD_DECAY_BUCKET = 100 条。
 */
export const MOOD_DECAY_BUCKET = 0.01;

/**
 * 三条腿里任一条成立就留痕（Round12）：
 * ① 越线：从「偏着」（|dev| ≥ 注入阈值）退到「不偏了」——整个衰减过程最多一次；
 * ② 大幅单步：一次退掉 ≥ MOOD_DECAY_EVENT_DELTA（长空档/大偏离看得见）；
 * ③ 跨档：偏离的可见值（0.01 一档）变了——每 tick 只退一点点时不会每 tick 写一行。
 * 三条都不看 dt：节拍变密只会让「跨档」来得更晚，不会静默，也不会按 tick 刷账本。
 */
export function shouldRecordMoodDecay(
  prevDeviation: number,
  nextDeviation: number,
  logThreshold: number,
): boolean {
  const before = Math.abs(prevDeviation);
  const after = Math.abs(nextDeviation);
  const drop = before - after;
  if (!(drop > 0)) return false;
  const gate = Number.isFinite(logThreshold) && logThreshold > 0 ? logThreshold : 0.05;
  if (before >= gate && after < gate) return true;
  // 0.2 - 0.02 在浮点里是 0.18000000000000002：边界值必须容差，否则「恰好退 0.02」永远不算。
  if (drop + 1e-9 >= MOOD_DECAY_EVENT_DELTA) return true;
  return Math.floor(before / MOOD_DECAY_BUCKET) > Math.floor(after / MOOD_DECAY_BUCKET);
}

/**
 * A2 Round28：衰减记账的最小累计落差。
 *
 * 旧写法拿「上一 tick 落库值」当锚，10 分钟一 tick 时单步只退约 7e-4（48h 半衰期），
 * 而旧档位是 0.01 —— 生产 70.6 小时空档、417 张快照、0 条 decay。
 * 现在累「纯衰减量」：每 tick 只加上本 tick 被半衰期退掉的那部分，攒够 minDrop 才落一行。
 */
export const MOOD_DECAY_LEDGER_MIN_DROP = 0.02;

/** 累计未记账的纯衰减量（非负）+ 起算时刻；null 表示还没起算。 */
export interface MoodDecayPendingState {
  pendingValence: number | null;
  pendingArousal: number | null;
  since: string | null;
}

export interface MoodDecayLedgerStep extends MoodDecayPendingState {
  /** 本次够格记一行时给出累计衰减（负号 = 向基线退）；不够格为 null。 */
  decay: { deltaValence: number; deltaArousal: number; hours: number; from: string | null } | null;
}

/**
 * 推进一步衰减账本（纯函数，worker 只负责读旧账、写新账）。
 *
 * 只累「纯衰减量」（decayMoodTowardBaseline 本 tick 退掉的那部分），不拿落库值差当衰减：
 * 自我调节会一次性拉回超出部分的 20%，那不是时间造成的退；记进账本会让「三天没动静
 * 自己降了一半」变成假账（24 tick 用例实测 8 条假 decay）。
 * 攒够 minDrop 落一行并把累计清零；没攒够就继续累，起算时刻不变。
 */
export function stepMoodDecayLedger(input: {
  previous: MoodDecayPendingState;
  perTickValence: number;
  perTickArousal: number;
  directionValence: number;
  directionArousal: number;
  now: string;
  minDrop?: number;
}): MoodDecayLedgerStep {
  const minDrop =
    Number.isFinite(input.minDrop) && (input.minDrop as number) > 0 ? (input.minDrop as number) : MOOD_DECAY_LEDGER_MIN_DROP;
  const since = typeof input.previous.since === "string" ? input.previous.since : input.now;
  const pendingValence = Math.max(0, (input.previous.pendingValence ?? 0) + Math.max(0, input.perTickValence));
  const pendingArousal = Math.max(0, (input.previous.pendingArousal ?? 0) + Math.max(0, input.perTickArousal));
  if (!(Math.max(pendingValence, pendingArousal) + 1e-12 >= minDrop)) {
    return { pendingValence, pendingArousal, since, decay: null };
  }
  const signV = input.directionValence < 0 ? -1 : 1;
  const signA = input.directionArousal < 0 ? -1 : 1;
  const fromMs = Date.parse(since);
  const nowMs = Date.parse(input.now);
  const hours = Number.isFinite(fromMs) && Number.isFinite(nowMs) ? Math.max(0, (nowMs - fromMs) / 3_600_000) : 0;
  return {
    pendingValence: 0,
    pendingArousal: 0,
    since: input.now,
    decay: {
      deltaValence: -signV * pendingValence,
      deltaArousal: -signA * pendingArousal,
      hours,
      from: since,
    },
  };
}

/**
 * 情绪是否已经到期（事件原值口径）。到期 = 衰减后 < 0.05，或年龄 > 6 个半衰期。
 * 这是「原因会过期」的判据：只要窗口里还有一条说得出口的对象就拿它当原因，
 * 注入面会永远写「因为 X 正在消退」——那不是记忆，是卡住的解释。
 */
export function isEmotionExpired(
  e: Pick<EmotionEvent, "at" | "intensity" | "halfLifeHours">,
  now: string,
): boolean {
  const at = Date.parse(e.at);
  const nowMs = Date.parse(now);
  if (!Number.isFinite(at) || !Number.isFinite(nowMs)) return true;
  if (nowMs - at > EMOTION_EXPIRY_HALF_LIVES * e.halfLifeHours * 3_600_000) return true;
  return decayedIntensity(e, now) < EMOTION_EXPIRY_INTENSITY;
}


/**
 * 「此刻还在场」的那条情绪：先看仍活跃的（强度 ≥0.15），其次才看窗口里最近一条；
 * 两者都要过到期判据，都不在 → undefined：只写心境、不写原因。
 */
export function pickCurrentEmotion<T extends EmotionEvent>(
  ranked: T[],
  latest: T | undefined,
  now: string,
): T | undefined {
  const live = ranked.find((e) => isReusableAffectObject(e.object) && !isEmotionExpired(e, now));
  if (live) return live;
  if (latest && isReusableAffectObject(latest.object) && !isEmotionExpired(latest, now)) return latest;
  return undefined;
}

/** 仍「在场」的情绪（强度 ≥ threshold），按衰减后强度降序。 */
export function activeEmotions(
  events: EmotionEvent[],
  now: string,
  threshold = 0.15,
): Array<EmotionEvent & { effectiveIntensity: number }> {
  return events
    .map((e) => ({ ...e, effectiveIntensity: decayedIntensity(e, now) }))
    .filter((e) => e.effectiveIntensity >= threshold)
    .sort((x, y) => y.effectiveIntensity - x.effectiveIntensity);
}

export function emptyMood(
  now: string,
  baseline?: { valence?: number; arousal?: number; dominance?: number },
): MoodState {
  return {
    valence: baseline?.valence ?? 0,
    arousal: baseline?.arousal ?? 0.3,
    dominance: baseline?.dominance ?? 0.5,
    baselineValence: baseline?.valence ?? 0,
    baselineArousal: baseline?.arousal ?? 0.3,
    baselineDominance: baseline?.dominance ?? 0.5,
    updatedAt: now,
    sampleCount: 0,
  };
}

/**
 * 心境积分：先前心境按半衰期衰减后作为先验，再与在场情绪做强度加权平均。
 * 无对象、无事件时也成立（回归基线）——这正是心境与情绪的区别。
 */
/** 基线 EMA 的参考节拍：10 分钟（旧实现把 α=0.02 当「每 tick」，这里钉在参考节拍上）。 */
export const BASELINE_EMA_REF_HOURS = 1 / 6;

/**
 * 把「每参考节拍 α」折算成「本段 dt 的等效 α」（Round13 A2）。
 * 用 1-(1-α)^(dt/ref) 而不是 α·dt/ref：前者对任意 dt 都落在 [0,1)，多次小步累乘等于一次大步。
 */
export function baselineEmaAlpha(dtHours: number): number {
  if (!(dtHours > 0)) return 0;
  return 1 - Math.pow(1 - BASELINE_EMA_ALPHA, dtHours / BASELINE_EMA_REF_HOURS);
}

/**
 * Round41：把「一批证据」折算成一次推进的 α：α_n = 1 − (1 − α)^n。
 * 墙钟不进公式——同一条证据隔 1 分钟还是 60 分钟到账，底子走的步数必须一样；
 * n = 1 时退回单条 α（traits.ts 的基线口径就按这个读），n = 0 时不推进。
 */
export function baselineEmaAlphaForCount(count: number): number {
  if (!(count > 0)) return 0;
  return 1 - Math.pow(1 - BASELINE_EMA_ALPHA, count);
}

/** 基线向中立收缩的半衰期：21 天（A2）。这是「底子的恢复节奏」，与心境半衰期（48h）不是一回事。 */
export const MOOD_NEUTRAL_HEAL_HALF_LIFE_HOURS = 21 * 24;
/** 中立的锚点：效价 0；唤醒与支配感回到「没什么事发生」时的常态值。 */
export const MOOD_NEUTRAL_AROUSAL = 0.3;
export const MOOD_NEUTRAL_DOMINANCE = 0.5;

/**
 * 静默期的中立收缩因子 2^(-dt/504h)（A2r4）。
 * 只乘在「先验与基线」上，不乘本轮新事件——新证据不该被当成要收缩的旧偏离。
 * 按 dt 复合，所以同一段墙钟无论切成几次 tick，收缩总量一致（稀疏/密集等价）。
 */
export function moodNeutralHealFactor(hours: number): number {
  if (!(hours > 0)) return 1;
  return Math.pow(2, -hours / MOOD_NEUTRAL_HEAL_HALF_LIFE_HOURS);
}

export function integrateMood(
  prev: MoodState | null,
  events: EmotionEvent[],
  now: string,
  cfg: Pick<SoulMaintenanceConfig, "moodHalfLifeHours">,
  baseline?: { valence?: number; arousal?: number; dominance?: number },
): MoodState {
  const base = prev ?? emptyMood(now, baseline);
  const dtHours = Math.max(0, (Date.parse(now) - Date.parse(base.updatedAt)) / 3_600_000);
  const priorWeight = Math.pow(2, -dtHours / Math.max(0.1, cfg.moodHalfLifeHours));
  // 先验不是「原样保留上一次读数」，而是「向基线回落一半衰期」：
  // 偏离量乘衰减权重再加回基线。否则没有新情绪时心境会永久停在旧值——
  // 那就成了「一次性情绪 = 永久人格」，正是要避免的开环。
  // A2（Round41 二修）：除「向基线回落」之外，还有一条**向中立收缩**的腿——
  // 基线本身是「这段日子的底子」，长期没有新证据时该慢慢回到中性，否则一次坏日子会把底子
  // 永久压低（旧实现里底子一旦到 -0.7 就再也回不来）。收缩半衰期 21 天，与心境半衰期无关：
  // 前者是人格底子的恢复节奏，后者是单次情绪的衰退节奏。
  // 关键：收缩按 dt 复合（2^(-Σdt/504h)），所以「1 分钟 ×10 次」与「直接 10 分钟」逐位相同；
  // 它也不替代证据——同一次 10 分钟里证据推动约 1.5e-2，收缩只有 1.6e-4。
  const heal = moodNeutralHealFactor(dtHours);
  const bvH = base.baselineValence * heal;
  const baH = MOOD_NEUTRAL_AROUSAL + (base.baselineArousal - MOOD_NEUTRAL_AROUSAL) * heal;
  const baseDom = base.baselineDominance ?? 0.5;
  const domH = MOOD_NEUTRAL_DOMINANCE + (baseDom - MOOD_NEUTRAL_DOMINANCE) * heal;
  const priorValence = bvH + (base.valence - base.baselineValence) * priorWeight * heal;
  const priorArousal = baH + (base.arousal - base.baselineArousal) * priorWeight * heal;
  const curDom = base.dominance ?? baseDom;
  const priorDominance = domH + (curDom - baseDom) * priorWeight * heal;
  let wSum = priorWeight;
  let vSum = priorValence * priorWeight;
  let aSum = priorArousal * priorWeight;
  let dSum = priorDominance * priorWeight;
  for (const e of events) {
    const w = decayedIntensity(e, now);
    if (w <= 0) continue;
    wSum += w;
    vSum += e.valence * w;
    aSum += e.arousal * w;
    dSum += (e.dominance ?? 0.5) * w;
  }
    const bv = bvH;
  const ba = baH;
  const nextValence = clamp(wSum > 0 ? vSum / wSum : bv, -1, 1);
  const nextArousal = clamp(wSum > 0 ? aSum / wSum : ba, 0, 1);
  const nextDominance = clamp(wSum > 0 ? dSum / wSum : baseDom, 0, 1);
  // 判据 10 / §6：基线不是常量而是慢速 EMA（参考节拍下 α=0.02）——一次事件不改变底子，
  // 长期偏在哪边，底子就往哪边挪。不回写基线的「基线」只是另一个瞬间读数。
  //
  // Round13 A2 复核：旧实现按**调用次数**推进（每 tick 都 ×0.02），60s 节拍 60 次与 10min 节拍 6 次
  // 得到两条不同曲线——同一段输入换个 tick 就是另一条，「生产 10 分钟节拍 ×72h」里基线 8 小时就
  // 追平心境、偏离归零，48h 半衰期名不副实。改成按 dt 折算：参考节拍（10 分钟）仍等价 α=0.02，
  // 更密的 tick 按比例取小步，同一段墙钟时间结果一致。
  // Round28（r28c-a1/a2）：基线只能被**证据**推动，不能被墙钟推动。旧实现每个 tick 都按
  // dt 折算推进 α，于是没有新情绪证据的静默期里底子仍在漂：锚段档位（valence − baseline）
  // 由这个 EMA 决定，生产 18 行严格 A/B 翻面期间 mood 事件是 0 条。
  // 现在只有本轮真的吸收了事件才推进；推进量与「事件分几批」无关（见下）。
  //
  // Round28（二修）：推进量必须与「事件被拆成几批」无关。把 dt 平摊到每条事件、再按条数复合
  // （1-(1-α(dt/n))^n），与「同一批事件分成 n 个 tick 各推一次」在数学上等价；直接乘 n 会让
  // 10 条事件一次到账比 10 个 tick 各 1 条快得多，节拍再次变成曲线的一部分。
  // Round41：推进量只由「吸收了几条证据」决定（见 baselineEmaAlphaForCount）——
  // 旧实现把 dt 平摊到每条事件，于是同一批证据换个节拍就是另一条曲线。
  const emaAlpha = baselineEmaAlphaForCount(events.length);
  const ema = (prev: number, next: number): number => prev + emaAlpha * (next - prev);
  return {
    valence: nextValence,
    arousal: nextArousal,
    dominance: nextDominance,
    baselineValence: clamp(ema(bv, nextValence), -1, 1),
    baselineArousal: clamp(ema(ba, nextArousal), 0, 1),
    baselineDominance: clamp(ema(domH, nextDominance), 0, 1),
    updatedAt: now,
    // A2 Round24：样本数是**累计**吸收过的真实事件条数（不是本轮条数）。
    // 旧写法按轮覆盖成 events.length，于是「这一轮没事件」被读成「从来没有过样本」：
    // 底子行在「底子偏沉」与「还没有形成可说的底子」之间每 tick 翻面，卡上的心境句也是同一症状。
    // 旧的错误是另一个极端（base.sampleCount + 86 每轮无脑累加，生产读到 3823 毫无意义）——
    // 这里累加的是真实事件条数，eventCount 才是它的定义，重跑同一批事件不会重复计数（幂等由调用侧去重）。
    sampleCount: (base.sampleCount ?? 0) + events.length,
  };
}


/* ───────────────────────────── P5 心境动力学（慢心境） ───────────────────────────── */

/**
 * 心境半衰期的合法区间（恢复 ADR 口径：48h 半衰期的积分态）。
 *
 * 默认 48h 不是新决定，是 ADR 原本写定的数
 * （docs/adr/0026-soul-self-maintenance-six-layers.md:54、
 * docs/adr/0027-soul-episode-layer.md:48）。P5 实现曾把区间抬到 72–168、缺省 72
 * 却没回写 ADR，这里按 ADR 收回。
 *
 * 下限 36h 是「最小的慢层」：24h 时周一被追账、周三就查无此事，等于没有慢层；
 * 上限 168h 是「再久就不是心境、是人格」的分界。
 */
export const MOOD_HALF_LIFE_MIN_HOURS = 36;
export const MOOD_HALF_LIFE_MAX_HOURS = 168;
export const MOOD_HALF_LIFE_DEFAULT_HOURS = 48;

/** 把任意来源的半衰期夹进 36–168（配置/旧行/参数都过这一道，写读两侧同口径）。 */
export function normalizeMoodHalfLife(hours: number | undefined | null): number {
  const h = typeof hours === "number" && Number.isFinite(hours) ? hours : MOOD_HALF_LIFE_DEFAULT_HOURS;
  return Math.min(MOOD_HALF_LIFE_MAX_HOURS, Math.max(MOOD_HALF_LIFE_MIN_HOURS, h));
}

/** 半衰期衰减因子 2^(-Δt/halfLife)；时间不可解析或未前进时返回 1（不虚构衰减）。 */
export function moodDecayFactor(halfLifeHours: number | undefined, from: string, now: string): number {
  const dtHours = (Date.parse(now) - Date.parse(from)) / 3_600_000;
  if (!Number.isFinite(dtHours) || dtHours <= 0) return 1;
  return Math.pow(2, -dtHours / Math.max(0.1, normalizeMoodHalfLife(halfLifeHours)));
}

export interface DecayedMood {
  valence: number;
  arousal: number;
  dominance: number;
  /** 偏离基线还剩多少（0..1）；48h 半衰期下两天 = 0.5、三天 ≈ 0.354。 */
  factor: number;
  /** 衰减后的效价偏离（valence - baselineValence）。 */
  deviationValence: number;
}

/**
 * 只按时间衰减心境：偏离量向基线回落，**不改**库里的现值。
 *
 * 读侧（召回/注入/面板）用它算「此刻还有多少」；写侧仍由 integrateMood 负责积分。
 * 两者分开的理由：衰减是纯函数、可回放，写侧一次 UPDATE 就再也算不出「三天前是多少」。
 */
export function decayMoodTowardBaseline(
  mood: Pick<MoodState, "valence" | "arousal" | "baselineValence" | "baselineArousal"> &
    Partial<Pick<MoodState, "dominance" | "baselineDominance" | "updatedAt">>,
  now: string,
  halfLifeHours?: number,
): DecayedMood {
  const factor = moodDecayFactor(halfLifeHours, mood.updatedAt ?? now, now);
  const bv = mood.baselineValence ?? 0;
  const ba = mood.baselineArousal ?? 0.3;
  const bd = mood.baselineDominance ?? 0.5;
  const valence = clamp(bv + (mood.valence - bv) * factor, -1, 1);
  const arousal = clamp(ba + (mood.arousal - ba) * factor, 0, 1);
  const dominance = clamp(bd + ((mood.dominance ?? bd) - bd) * factor, 0, 1);
  return { valence, arousal, dominance, factor, deviationValence: valence - bv };
}

/** 偏离超过这个幅度才谈「调节」：±0.35 以内是正常起伏，不该被抹平。 */
export const MOOD_REGULATION_TRIGGER = 0.35;
/** 每次调节把偏离往基线拉回 20%：一次抹平是失真，不拉是开环。 */
export const MOOD_REGULATION_PULL = 0.2;
/**
 * 回滞带宽：只有「上一 tick 的偏离已经低于 trigger - 0.05」时，这一轮再越线才算重新进入调节。
 *
 * 没有回滞时，偏离在 0.35 附近抖动会让「进入调节」反复成立（a2 Round21 实测 36 tick 里落 6 条），
 * 账本读起来像每十分钟调节一次；加回滞后，持续调节不再刷行。
 *
 * 为什么不用「回落到 0.25 以下」当上一轮下限（Round21 第一版，已被 r73-a2b 的保真仿真推翻）：
 * 真实 integrateMood 的先验权重约 0.998，单 tick 增量不到 0.05，渐进升温从 0.293 一步跨到 0.435 时
 * 上一 tick 仍在带内 —— 于是「进入」全程一次不记，从「每一 tick 都记」错到「永远不记」。
 * 带宽钉在 trigger 附近（0.30）才能同时满足：真跨线要记、贴着阈值抖不记。
 */
export const MOOD_REGULATION_HYSTERESIS = 0.05;

/** 是否算「重新进入调节」：上一轮确实低于 trigger 的带宽下限、这一轮又越过 trigger。 */
export function isMoodRegulationEntry(
  prevDeviation: number,
  nextDeviation: number,
  opts?: { trigger?: number; hysteresis?: number },
): boolean {
  const trigger = clamp01(opts?.trigger ?? MOOD_REGULATION_TRIGGER);
  const band = clamp01(opts?.hysteresis ?? MOOD_REGULATION_HYSTERESIS);
  const prev = Number.isFinite(prevDeviation) ? Math.abs(prevDeviation) : 0;
  const next = Number.isFinite(nextDeviation) ? Math.abs(nextDeviation) : 0;
  return next >= trigger && prev < Math.max(0, trigger - band);
}

/**
 * 心境自我调节：偏离基线太远时，把偏离量往回收一档（不是清零）。
 *
 * 这是「调节」与「衰减」的区别：衰减是时间的事，调节是此刻的事——同一小时内被连续
 * 三次追账，心境不该线性冲到 -1；但也不能压回基线，那等于没听见。
 */
export function regulateMood(
  mood: MoodState,
  opts?: { trigger?: number; pull?: number },
): { mood: MoodState; deltaValence: number; deltaArousal: number; applied: boolean } {
  const trigger = clamp01(opts?.trigger ?? MOOD_REGULATION_TRIGGER);
  const pull = clamp01(opts?.pull ?? MOOD_REGULATION_PULL);
  const dv = mood.valence - mood.baselineValence;
  const da = mood.arousal - mood.baselineArousal;
  if (Math.abs(dv) < trigger && Math.abs(da) < trigger) {
    return { mood, deltaValence: 0, deltaArousal: 0, applied: false };
  }
  // 只回收超过阈值的部分（超出多少收多少），阈值内的自然起伏保留。
  const cutV = Math.sign(dv) * Math.max(0, Math.abs(dv) - trigger) * pull;
  const cutA = Math.sign(da) * Math.max(0, Math.abs(da) - trigger) * pull;
  return {
    mood: {
      ...mood,
      valence: clamp(mood.valence - cutV, -1, 1),
      arousal: clamp(mood.arousal - cutA, 0, 1),
    },
    deltaValence: -cutV,
    deltaArousal: -cutA,
    applied: cutV !== 0 || cutA !== 0,
  };
}

/** 「此刻心境相对基线偏哪边」的符号阈值：小于它只是噪声，不供召回使用。 */
export const MOOD_SIGN_MIN_DEVIATION = 0.05;

/**
 * 召回侧读的心境符号：把存下来的心境按半衰期衰减后再判方向。
 *
 * 旧实现直接拿 soul_state 的现值减基线：没有新事件的几天里，心境一辈子不衰减，
 * 召回就被同一次事件永久偏置。这里先衰减再取符号，且阈值内归 0（宁缺毋滥）。
 */
export function moodSignAt(
  mood: Pick<MoodState, "valence" | "baselineValence"> & { updatedAt?: string },
  now: string,
  halfLifeHours?: number,
  minDeviation = MOOD_SIGN_MIN_DEVIATION,
): number {
  const dv = decayMoodTowardBaseline(
    { valence: mood.valence, arousal: 0, baselineValence: mood.baselineValence, baselineArousal: 0, updatedAt: mood.updatedAt ?? now },
    now,
    halfLifeHours,
  ).deviationValence;
  return Math.abs(dv) >= minDeviation ? Math.sign(dv) : 0;
}


const OBJECT_OPENERS: Record<string, string> = { "（": "）", "(": ")", "「": "」", "《": "》", "“": "”", "‘": "’" };
const OBJECT_CLOSERS = new Set(Object.values(OBJECT_OPENERS));
// 不切 ASCII 冒号：路径（D:/TDB/...）会被切半成「继续 D」，长度门就挡不住它了。
const OBJECT_CUTS = new Set(["。", "；", ";", "！", "!", "？", "?", "\n", "，", ",", "、", "："]);
/**
 * 按句界切第一句；括号（含书名号/引号）里的分隔符不算句界。
 * 括号没配平返回 null——宁可没有原因，也不让开着的括号进卡面；
 * 多出来的右括号是上游剥弹头的残留（「召回链路漏投影）」），直接丢掉。
 */
function cutAtTopLevel(text: string): string | null {
  const stack: string[] = [];
  let out = "";
  for (const ch of text) {
    const closer = OBJECT_OPENERS[ch];
    if (closer !== undefined) {
      stack.push(closer);
      out += ch;
      continue;
    }
    if (OBJECT_CLOSERS.has(ch)) {
      if (stack.length === 0) continue;
      const want = stack.pop()!;
      if (want !== ch) continue;
      out += ch;
      continue;
    }
    if (stack.length === 0 && OBJECT_CUTS.has(ch)) break;
    out += ch;
  }
  return stack.length > 0 ? null : out;
}

/**
 * 情绪对象抽取（确定性，零 LLM）：L1 只有 content 摘要，没有结构化 object 字段，
 * 所以从记录正文首句里取一个「话题短语」当对象（如「被指出假绿」）。
 * 取不到（空/纯代词/超短）就返回空串——空对象时 readMood 不写原因（不编造对象）。
 */
export function deriveEmotionObject(raw?: string | null): string {
  if (typeof raw !== "string") return "";
  let s = raw.replace(/\s+/g, " ").trim();
  // 去弹头与引用包装
  s = s.replace(/^[-*+·•]\s*/, "").replace(/^\[(?:strict_rule|identity|self_identity)\]\s*/, "").replace(/^[「"'（(]+/, "");
  // 指令式开头是「这次要做什么」，不是「因为什么」：剥掉后再判断，
  // 否则「必须把召回链路修好」会被当成一个可复用情境锚。
  for (let i = 0; i < 3; i += 1) {
    const stripped = s.replace(/^(?:必须|需要|应该|应当|请|务必|记得|一定要)[，,、：:]?\s*/u, "");
    if (stripped === s) break;
    s = stripped;
  }
  // 取首个句子/分句（情绪对象是「这次什么事」，不是整段记录）。
  // 中文逗号、顿号、冒号也算分句边界：生产里 episode.object 常是整句，
  // 不切开就永远超过 24 字上限，对象锚恒为空、心境门恒不可达。
  // 但括号里的分隔符不是句界（P6 生产：按旧口径硬切会把左括号留在句尾、右括号扔掉）。
  const cut = cutAtTopLevel(s);
  if (cut === null) return "";
  s = cut.trim().replace(/[，,：:、\s]+$/, "");
  // 句尾征询剥掉，但整句不丢（S13 生产：「…就别催我干活了 行吗」）。
  // 丢成空串会让「现在」块退回「心里那点X还在」，对象锚消失。
  const asked = s.replace(/[\s，,]*(?:行不行|行吗|好吗|好不好|可以吗|成吗|对吧|是吧|对不对|你说呢|怎么样|如何)$/u, "").trim();
  if (asked !== s && asked.length >= 2) s = asked;
  if (s.length < 2) return "";
  if (/^(?:用户|他|她|我|对方|记录|内容)$/.test(s)) return "";
  // 泛化指代不是对象：拿「这件事」当锚会和任何后续事件误配。
  if (/^(?:这件事|这事|此事|这次的事|这个问题|那个问题|上述问题)$/u.test(s)) return "";
  // 上限必须与 isReusableAffectObject 一致：旧实现截到 24+「…」=25 字，21–24 字原句原样返回
  // 又被 20 字上界整句拒掉——这一段长度成了永远进不了判断的死区；超过上限的长句也不再
  // 截断充数（「【任务】把 GitHub issue …」这种前缀不是可复用情境），直接不算对象。
  return s.length > 24 ? "" : s;
}


/** 相对基线的读法：短语 + 可选原因（原因只来自真实对象）。 */
export function readMood(
  mood: MoodState,
  opts?: { emotion?: Pick<EmotionEvent, "object" | "label"> & { effectiveIntensity?: number }; threshold?: number },
): MoodReading {
  const threshold = opts?.threshold ?? 0.15;
  const dv = mood.valence - mood.baselineValence;
  const da = mood.arousal - mood.baselineArousal;
  const tone = dv >= threshold ? "偏积极" : dv <= -threshold ? "偏沉" : "平稳";
  const tension = da >= threshold ? "更绷紧" : da <= -threshold ? "更松弛" : "";
  // 第三维：撑不撑得住。只在库里有这一列时读，旧行缺列就不写这半句（不假装知道）。
  const baseDom = mood.baselineDominance;
  const dd =
    typeof mood.dominance === "number" && typeof baseDom === "number" ? mood.dominance - baseDom : undefined;
  const grip = dd === undefined ? "" : dd >= threshold ? "更能撑住" : dd <= -threshold ? "有点被动" : "";
  const phrase = [`比基线${tone}`, tension, grip].filter((s) => s !== "").join("、");
  const e = opts?.emotion;
  const object = typeof e?.object === "string" ? e.object.trim() : "";
  // 有对象就写原因。强度只决定措辞：还强就写「反复出问题」，
  // 衰减过半就写「正在消退」。不因衰减把原因藏掉——藏掉等于假装没发生过。
  const strong = (e?.effectiveIntensity ?? 0) >= 0.4;
  const reason =
    object !== "" && isReusableAffectObject(object)
      ? `因为「${object}」${strong ? emotionReasonSuffix(e?.label ?? "") : "正在消退"}`
      : undefined;
  return {
    mood,
    deltaValence: dv,
    deltaArousal: da,
    ...(dd === undefined ? {} : { deltaDominance: dd }),
    phrase,
    reason,
  };
}

function emotionReasonSuffix(label: string): string {
  switch (label) {
    case "悬着":
      return "还没收口";
    case "恼火":
      return "反复出问题";
    case "失望":
      return "结果不如预期";
    case "不安":
      return "走向还不确定";
    case "振奋":
      return "推进得比预期顺";
    case "愧疚":
      return "我没做到位";
    case "害羞":
      return "当众被看见了";
    case "委屈":
      return "不是我造成的";
    case "开心":
      return "被当众肯定了";
    case "安心":
      return "我自己收口了";
    case "意外":
      return "超出了预期";
    default:
      return "仍在影响我";
  }
}

/** 注入形态：一行，绝不写成绝对档位。 */
/** 情绪对象的注意力方向：不是又读一个数，而是决定「先看哪一类自己的记录」。 */
export type MoodFocus = "self" | "conflict" | "repair" | "none";

// 覆盖全部 24 个标签（平静除外：平静不偏）。旧版只映射 12 个，另 12 个
// （悬着/感激/着急/无奈/意外/释然/尴尬/失落/烦躁/欣慰/同情）一律 none，
// 于是「当众出岔子的尴尬」「被催的着急」「推不动的失落」都不参与注意力重排与情绪门。
const SELF_FOCUS_LABELS: ReadonlySet<string> = new Set([
  "愧疚",
  "害羞",
  "不安",
  "尴尬",
  "悬着",
  "着急",
  "失落",
  "意外",
]);
const CONFLICT_FOCUS_LABELS: ReadonlySet<string> = new Set([
  "恼火",
  "委屈",
  "失望",
  "烦躁",
  "无奈",
  "同情",
]);
const REPAIR_FOCUS_LABELS: ReadonlySet<string> = new Set([
  "安心",
  "踏实",
  "笃定",
  "振奋",
  "开心",
  "自豪",
  "释然",
  "欣慰",
  "感激",
]);

/**
 * 把当下情绪翻译成注意力方向（确定性，不看强度）：
 *  - 自我向（愧疚/害羞/不安/尴尬/悬着/着急/失落/意外）→ self：先看自己哪次没做对；
 *  - 向外向（恼火/委屈/失望/烦躁/无奈/同情）→ conflict：先看关系里那次冲突；
 *  - 修复向（安心/踏实/笃定/振奋/开心/自豪/释然/欣慰）→ repair：先看补上了什么；
 *  - 平静 → none（不偏）。
 * 无有效对象（含「最近一次肯定/否定」这类假对象）→ none，不偏。
 */
export function moodFocusOf(label: string): MoodFocus {
  const l = (label ?? "").trim();
  if (l === "") return "none";
  return SELF_FOCUS_LABELS.has(l) ? "self" : CONFLICT_FOCUS_LABELS.has(l) ? "conflict" : REPAIR_FOCUS_LABELS.has(l) ? "repair" : "none";
}

export function moodAttention(mood: SoulMoodState): { object: string; focus: MoodFocus } {
  // 在场情绪优先；已退场的看历史标签（同一对象近一周还在反复时由读侧补进 historyEmotion）。
  // 顺序固定：先看现在真在难受什么，再看这件事的历史形状。
  const live = (mood.emotion?.object ?? "").trim();
  if (live !== "" && isReusableAffectObject(live)) {
    return { object: live, focus: moodFocusOf((mood.emotion?.label ?? "").trim()) };
  }
  const past = (mood.historyEmotion?.object ?? "").trim();
  if (past === "" || !isReusableAffectObject(past)) return { object: "", focus: "none" };
  return { object: past, focus: moodFocusOf((mood.historyEmotion?.label ?? "").trim()) };
}

/**
 * 情绪改变判断的第二处落点（2026-11-06，round 9）：不是换一句文案，而是决定这一轮
 * 「长不长我是谁」。愧疚/害羞/不安还挂在一个没修好的对象上时，把同一批证据写成
 * identity/values 就是把一次欠账升格成身份；恼火/委屈还没收口时同理——先修，再定我是谁。
 * 修复一旦写下（或情绪转为修复向），当轮不拦：这不是永久封禁，是排期。
 */
export interface MoodGrowthDeferral {
  defer: Array<"identity" | "values">;
  code: "mood_defer_self" | "mood_defer_conflict";
  reason: string;
}

export function moodGrowthGate(input: {
  focus: MoodFocus;
  object: string;
  count: number;
  repaired: boolean;
}): MoodGrowthDeferral | null {
  const object = (input.object ?? "").trim();
  if (object === "" || input.count < 2) return null;
  if (input.focus === "self" && !input.repaired) {
    return {
      defer: ["identity", "values"],
      code: "mood_defer_self",
      reason: `「${object}」上已经 ${input.count} 次没修好，这一轮先修，不重写我是谁`,
    };
  }
  if (input.focus === "conflict") {
    return {
      defer: ["identity", "values"],
      code: "mood_defer_conflict",
      reason: `和「${object}」的冲突还没收口，这一轮不把它写成我的立场`,
    };
  }
  return null;
}

/**
 * 判据 10 / §6 G4：没有存活情绪时也要有一行「底子」（否则静默 30h 后注入面空白，
 * 读侧无法区分「平静」与「没跑」）。四档按相对基线的偏离绝对值，阈值 0.10 / 0.25 / 0.45。
 * R28（r28f-a2 CP1）：原三档 0.15 / 0.4 在 181 个 valence 采样点上只产出 5 种文本，
 * 读侧看不出「偏沉 0.2」与「偏沉 0.4」的差别；加一档不改变闭集性质（仍是确定性模板，
 * 不引入第二模型端点），只把可判读的粒度从 3 档提到 4 档（含正负共 7 句 + 无样本 1 句）。
 */
export function baselineToneOf(
  mood: Pick<SoulMoodState, "valence" | "baselineValence"> & { sampleCount?: number },
): {
  tier: "calm" | "slight" | "lean" | "strong";
  text: string;
} {
  // A2 Round9 复核：sampleCount=0 表示「还没有任何心境样本」（新租户 / 事件窗口为空）。
  // 旧实现只看 |valence - baselineValence|，此时两值都是 0，于是输出「底子平静」——把
  // 「没跑过」说成「平静」，正是本函数注释与 card-service.ts:605 的 sampleCount>0 门要避免的。
  if ((mood.sampleCount ?? 0) <= 0) return { tier: "calm", text: "还没有形成可说的底子" };
  const dv = mood.valence - mood.baselineValence;
  const abs = Math.abs(dv);
  if (abs <= 0.1) {
    // r6a2：偏离小不等于平静——效价与基线同时压在 -0.55 时，读侧看到「平静」是把水位当成了变化。
    // 绝对水位够低（或够高）时改说「偏低 / 偏高」：tier 仍是 calm（相对没在动），文字不撒谎。
    if (mood.baselineValence <= -0.3) return { tier: "calm", text: "底子偏低" };
    if (mood.baselineValence >= 0.3) return { tier: "calm", text: "底子偏高" };
    return { tier: "calm", text: "底子平静" };
  }
  if (abs <= 0.25) return { tier: "slight", text: dv > 0 ? "底子略偏积极" : "底子略偏沉" };
  if (abs <= 0.45) return { tier: "lean", text: dv > 0 ? "底子偏积极" : "底子偏沉" };
  return { tier: "strong", text: dv > 0 ? "底子很积极" : "底子很沉" };
}

export function renderMoodLine(mood: SoulMoodState, opts?: Parameters<typeof readMood>[1]): string {
  const emotion = opts?.emotion ?? (mood.emotion ? { object: mood.emotion.object, label: mood.emotion.label, effectiveIntensity: mood.emotion.intensity } : undefined);
  const r = readMood(mood, { ...opts, emotion });
  // 判据 10：没有存活情绪（或对象不可复用）时输出「底子行」，不留空白；
  // 但立场/提示句仍要保留——它们是可复核的事实，不是情绪的附属品。
  const liveObject = typeof emotion?.object === "string" && isReusableAffectObject(emotion.object);
  const primary = (emotion?.label ?? "").trim();
  const noLiveEmotion = !liveObject || primary === "";
  // 混合：主情绪之外还压着一条（强度 ≥ 0.3）。只报一个标签会把「恼火里带着着急」说成「恼火」。
  const second = mood.blend && mood.blend.intensity >= 0.3 ? mood.blend.label.trim() : "";
  const compound = primary !== "" && second !== "" ? compoundMoodName(primary, second) : "";
  const mix =
    second === "" || second === primary
      ? ""
      : primary === ""
        ? second
        : `${primary}里带着${second}${compound !== "" ? `（${compound}）` : ""}`;
  const body = mix === "" ? r.phrase : `${r.phrase}，${mix}`;
  const head = noLiveEmotion
    ? `近期心境：${baselineToneOf(mood).text}。`
    : r.reason
      ? `近期心境：${body}，${r.reason}。`
      : `近期心境：${body}。`;
  // 复发判断不看半衰期。同一对象出现过几次，是事实，不因情绪消退而消失。
  const stance = mood.objectStance ?? "";
  // 情绪还要给出一个当场做得到的动作。没有可复用对象时不写——否则就成了无来由的行为指令。
  const objectOk = typeof emotion?.object === "string" && isReusableAffectObject(emotion.object);
  const hint = objectOk ? emotionBehaviorHint(primary) : "";
  // 三句各自成句：立场与提示都不带句号时，直接拼会粘成「要不要挡先摆证据」。
  const asSentence = (text: string): string => {
    const t = (text ?? "").trim();
    return t === "" ? "" : /[。！？]$/u.test(t) ? t : t + "。";
  };
  return `${head}${asSentence(stance)}${asSentence(hint)}`;
}

/** 两个情绪叠在一起时的中文复合名。没有公认说法的组合就不硬造，返回空串。 */
export function compoundMoodName(a: string, b: string): string {
  const key = [a, b].sort().join("+");
  const table: Record<string, string> = {
    "愧疚+着急": "懊恼",
    "失望+恼火": "憋闷",
    "不安+委屈": "憋屈",
    "开心+感激": "欣慰",
    "不安+着急": "心慌",
    "失望+着急": "灰心",
  };
  return table[key] ?? "";
}

/**
 * 情绪对应的当场动作（确定性，零 LLM）。这是「情绪进入行为」的最小落点：
 * 同一标签永远给同一句，模型不能自评「我有没有被情绪影响」。
 */
export function emotionBehaviorHint(label: string): string {
  switch ((label ?? "").trim()) {
    case "害羞":
      return "此刻先摆证据，少说一句场面话。";
    case "尴尬":
      return "先把场面接住，别绕。";
    case "愧疚":
      return "此刻先修，再解释。";
    case "委屈":
      return "先亮事实，不赌气。";
    case "恼火":
      return "先核对是不是又没修好，再开口。";
    case "烦躁":
      return "挑一件现在就能改的做。";
    case "着急":
      return "先给时间点，别铺陈。";
    case "悬着":
      return "先问清收口标准，再动手。";
    case "不安":
      return "先要一手证据，别靠猜。";
    case "失望":
      return "说清哪一步没成，别泛泛带过。";
    case "失落":
      return "把不能控制的部分讲明，别揽成自己的错。";
    case "无奈":
      return "先记下不认同的点，照做也说清代价。";
    case "释然":
      return "把这个收口写下来，别当没发生过。";
    case "安心":
      return "把做法留成可复用的步骤。";
    case "欣慰":
      return "把这次做对的地方说清楚。";
    case "自豪":
      return "把功劳分给具体做过的事，别抬成我是谁。";
    case "开心":
      return "把被肯定的那一点记住，别扩成整体评价。";
    case "感激":
      return "说清谢在哪件事上。";
    case "同情":
      return "先问他要什么，不替他决定。";
    case "振奋":
      return "趁热把下一步落成动作，别只兴奋。";
    case "踏实":
      return "按现在的节奏继续，不加速。";
    case "笃定":
      return "把判断和依据一起写下来。";
    case "意外":
      return "先确认这是新信息还是我看漏了。";
    case "平静":
      return "";
    default:
      return "";
  }
}

/**
 * 情绪进入判断（不是情绪进入文案）：把「此刻偏沉/偏积极」转成一条**下一次同类情境的
 * 默认动作倾向**——偏沉时先按最坏情况挡一下，偏积极时先信一次再验证。它只在有真实对象
 * （episode.object）且偏离超过阈值时出现；没有对象就只剩心境，不伪造「因为」。
 *
 * 这是确定性的：同一 mood + 同一 episode 永远给同一句；模型无法自评它「有没有被情绪影响」。
 */
export interface ObjectHit {
  object: string;
  intensity: number;
  valence: number;
  /** 后来的事件是否把这件事修好了。 */
  repaired?: boolean;
  /** 有时间才谈「最近一次」。没有时间的旧调用仍按「曾经修过」。 */
  at?: string;
}

export interface ObjectRecurrence {
  object: string;
  count: number;
  peak: number;
  repaired: boolean;
  /** 同一对象再次出现时的默认动作。次数/强度/修复任一变化，这句话必须变。 */
  stance: string;
}

/** 同一对象的复发统计：纯函数，供判断与反事实回放共用。 */
export function objectRecurrence(hits: ObjectHit[], object?: string): ObjectRecurrence {
  const key = (object ?? hits[0]?.object ?? "").trim();
  const mine = hits.filter((h) => h.object.trim() === key);
  const count = mine.length;
  const peak = mine.reduce((m, h) => Math.max(m, Math.abs(h.intensity)), 0);
  // 有时间就只看最近一次：三个月前补过一次，不能让今天的新欠账永远读成「先核对修复」。
  // 没有时间的调用方（旧测试、反事实）仍按「曾经修过」，避免无 at 时把 repaired 判丢。
  const dated = mine.filter((h) => typeof h.at === "string" && h.at !== "");
  const repaired = dated.length > 0
    ? [...dated].sort((a, b) => Date.parse(b.at ?? "") - Date.parse(a.at ?? ""))[0]?.repaired === true
    : mine.some((h) => h.repaired === true);
  let stance = "先核对再动";
  if (count === 0) stance = "没有这段史，按事本身判断";
  else if (repaired) stance = "先核对修复是否还在，再决定要不要挡";
  else if (count >= 2 || peak >= 0.7) stance = "同类再出现先挡一下";
  else stance = "记着一次，先核对再动";
  return { object: key, count, peak: Number(peak.toFixed(3)), repaired, stance };
}

export function moodBiasLine(
  mood: MoodState,
  opts?: {
    episode?: Pick<SoulEpisode, "object" | "valence">;
    threshold?: number;
    /** 同一对象的历史。传入后判断跟复发/修复走，不再只看正负偏移。 */
    hits?: ObjectHit[];
  },
): string | null {
  const threshold = opts?.threshold ?? 0.15;
  const dv = mood.valence - mood.baselineValence;
  const object = typeof opts?.episode?.object === "string" ? opts.episode.object.trim() : "";
  // 同一对象的复发史优先于心境数值：出现过几次、修没修好是事实，心境回到基线也不该忘。
  // 只要给了 hits 且对象可复用就出判断；偏移门只管没有对象史的那条旧路。
  if (opts?.hits && object !== "" && isReusableAffectObject(object)) {
    const rec = objectRecurrence(opts.hits, object);
    // r6a2：一次旧账不算「对象史」——只要给了 hits 就出判断，曾让 35% 的判断绕开偏移门。
    // 复发过（≥2 次）才有资格不看心境数值；单次仍回到偏移门。
    if (rec.count >= 2) return `此刻面对「${object}」：${rec.stance}。`;
  }
  if (Math.abs(dv) < threshold) return null;
  if (object === "" || !isReusableAffectObject(object)) return null;
  return dv < 0
    ? `此刻我更防着「${object}」：同类的事再出现，我会先按最坏情况挡一下。`
    : `此刻我更愿意在「${object}」上多走一步：先信一次，再验证。`;
}

/**
 * 反事实：同一模糊情境，有这段情绪/关系史和没有，判断必须不同。
 * 纯函数。history 为空时 withHistory 与 without 相同，调用方应标「未采集」。
 */
export function counterfactualStance(
  situation: string,
  hits: ObjectHit[],
): { situation: string; withHistory: string; withoutHistory: string; differs: boolean } {
  const object = extractAffectReferent(situation) || hits[0]?.object || "这件事";
  const withRec = objectRecurrence(hits, object);
  const without = objectRecurrence([], object);
  return {
    situation,
    withHistory: withRec.stance,
    withoutHistory: without.stance,
    differs: hits.length > 0 && withRec.stance !== without.stance,
  };
}

function clamp(n: number, lo: number, hi: number): number {
  if (!Number.isFinite(n)) return lo;
  return Math.min(hi, Math.max(lo, n));
}
export function clamp01(n: number): number {
  return clamp(n, 0, 1);
}

/**
 * 从一段原话里抽出「对谁 / 因为什么」。
 * 整段任务标题不能当对象，但标题里的人、被指出的错、被要求守住的事可以。
 * 抽不到返回空串——空只表示这句里没有可复用原因，不表示情绪没有发生。
 */
export function affectAnchorOf(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "";
  const s = raw.replace(/\s+/gu, " ").trim();
  if (s === "") return "";
  // 2026-11-07（task-27/P2-2）：这里原来写死了一条「主理人姓名命中就返回该姓名」的正则——
  // 把某个租户的人名焊进判据，换一个人用同一套代码就永远抽不到对象。
  // 姓名属于数据：只识别人称主语（`X说/指出/要求…`）并返回可复用的「他」。
  // 返回代词而不是猜那个名字——上下文里没有可信的姓名源时，不凭一句话编造身份。
  if (/^(?!(?:我|你|他|她|它|咱|用户))[一-龥]{1,4}(?:说|指出|要求|问|觉得|认为|批评|夸|让|叫|催)/u.test(s)) return "他";
  const quoted = /[「"']([^」"']{2,12})[」"']/u.exec(s);
  if (quoted && isReusableAffectObject(quoted[1]!)) return quoted[1]!;
  if (/(?:假绿|自欺|编造)/u.test(s)) return "假绿";
  // 甩锅/错怪必须先于通用「不对」判：否则「这处不对不是我弄的」会被记成
  // 「被当面指出不对」，委屈（exculpated+violated）永远拿不到自己的原因。
  if (/(?:不是我的问题|并非我的问题|不是我做|错怪|甩锅|不是我弄)/u.test(s)) return "被错怪";
  if (/(?:不对|错了|搞错|没做到|重做)/u.test(s)) return "被当面指出不对";
  if (/(?:先取证|先验证|不许改)/u.test(s)) return "先取证再改";
  if (/(?:信任|交给你|你自己)/u.test(s)) return "把方案权交出来";
  // 以下四条是「可复用情境对象」：不是任务标题，而是换任务仍然成立的社会情境。
  // 生产实测：害羞的七条事件因「裁决 PASS-WITH-CONCERNS…」整句 >20 字被拒，
  // 安心的「按生产级标准落地并测试」又因含「落地」被拒——六种情绪里两种因此永远
  // 没有原因、只落成读数（2026-11-06 只读盘）。对象必须是可复用的，才配进判断。
  if (/(?:裁决\s*PASS-WITH-CONCERNS|adversary 裁决|Lead 定夺|公开裁决)/iu.test(s)) return "公开裁决";
  if (/(?:按生产级标准|生产级标准|生产级交付)/u.test(s)) return "生产级标准";
  if (/(?:不放心|信不过|不靠谱|不敢用|靠不住)/u.test(s)) return "他对我的信任";
  return "";
}

/** 闭集语义锚的全部取值：事件对象恰好等于其中之一时，说明它记的是情境，不是话题。 */
export const AFFECT_ANCHORS: readonly string[] = [
  "他",
  "假绿",
  "被错怪",
  "被当面指出不对",
  "先取证再改",
  "把方案权交出来",
  "公开裁决",
  "生产级标准",
  "他对我的信任",
];

/** 对象是不是闭集语义锚（用于「按话题配对」与「按对象配对」的分流）。 */
export function isAffectAnchor(value: string | null | undefined): boolean {
  return typeof value === "string" && AFFECT_ANCHORS.includes(value);
}

/**
 * 兼容口径：语义锚优先，抽不到再退回话题短语（deriveEmotionObject）。
 * 事件层用 affectAnchorOf（ADR-0055：整句退回会让同一件事的两种说法配不上），
 * 情绪读数仍用本函数——那里的对象只用来写「因为「X」」，长一点无所谓。
 */
export function extractAffectReferent(raw: string | null | undefined): string {
  const anchor = affectAnchorOf(raw);
  if (anchor !== "") return anchor;
  if (typeof raw !== "string") return "";
  const derived = deriveEmotionObject(raw.replace(/\s+/gu, " ").trim());
  return isReusableAffectObject(derived) ? derived : "";
}

/**
 * 能当情绪原因的对象：对人、对一件可复用的事。
 * 任务标题、压缩信封、系统提示、路径、「最近一次肯定/否定」一律不算。
 */
export function isReusableAffectObject(raw: string): boolean {
  const s = raw.trim();
  // 人称代词是**指针**不是填充词：它指向对话里的那个人，换任务/换项目都还成立。
  // 因为在 task-27/P2-2 删掉姓名硬编码之后，「因为他」就是最稳的可复用对象——
  // 若这里继续按 2 字下限拒掉，心境行会永远写不出原因（只剩读数）。
  if (s === "他" || s === "她") return true;
  // 与 deriveEmotionObject 的 24 字上限对齐：21–24 字的完整情境短语可当对象，超长一律不算。
  if (s.length < 2 || s.length > 24) return false;
  // A2r4（2026-11-23）：ASCII 技术词/标识符不是「那个人」。
  // 生产实测 emotion_object 落库是 degrade，卡面写成「心里那点平静还在，冲着degrade。」。
  if (/^[\x20-\x7E]+$/u.test(s)) return false;
  // 与 deriveEmotionObject 同一条：泛化指代不算可复用情境（会和任何后续事件误配）。
  if (/^(?:这件事|这事|此事|这次的事|这个问题|那个问题|上述问题)$/u.test(s)) return false;
  if (/最近一次(?:肯定|否定)/u.test(s)) return false;
  if (/\[Compressed|system-reminder|Open objectives|TASK AS OF/iu.test(s)) return false;
  if (/[<>{}\[\]`]/u.test(s)) return false;
  // 问句/商量句是「这次要做什么」，不是「因为什么」：把整句「这个是不是没必要了」当原因，
  // 心境行就会变成对一次性任务的长期偏见。
  if (/[？?]/u.test(s)) return false;
  if (/(?:是不是|是否|为什么|怎么|怎么办|要不要|能否|可不可以|有没有|行不行|你说呢)/u.test(s)) return false;
  if (/(?:[A-Za-z]:[\\/]|\/(?:[\w.-]+\/)+|https?:)/u.test(s)) return false;
  if (/(?:\d{4}-\d{2}-\d{2}|#\d+|\b[0-9a-f]{7,}\b)/iu.test(s)) return false;
  // 人事相关的话题才有「因为谁」；纯任务词（完成/修复/落地…）不配当长期原因。
  // 判据是人称/角色词，不是某个具体姓名——姓名属于数据，不属于代码。
  if (/(?:完成|修复|回归|验证|切换|重构|落地|推进|实现|工单|票)/u.test(s) && !/他|她|你|用户/u.test(s)) return false;
  // 整句关系陈述不算原因（t21/F4）。原因要短、要指向**一个可复用的对象**；而
  // 「他是林夏的师父」「我和他吵了一架」是一次对话里的整个断言——把它当对象，
  // 一次对话就会被永久写进心境行（"因为「他是林夏的师父」正在消退"），
  // 而且关系本身另有 soul_person_relation 这个一等公民，不该从情绪对象这里侧写。
  // 只挡断言式关系句，正常短语（导出报错、这个报错堆栈）必须放行。
  // A15（2026-11-24）：关系的名目不是原因（生产实测「用户与 AI 约定」被写成「冲着用户与 AI 约定」）。
  // 只挡「主体 + 与/和/跟 + 主体」的紧邻写法，正常短语照旧放行。
  if (/^(?:我|你|他|她|咱|用户|对方|助手|AI|系统)(?:与|和|跟)\s*(?:我|你|他|她|咱|用户|对方|助手|AI|系统)/u.test(s)) return false;
  if (/(?:是|就是|做为|作为).{1,12}的(?:师父|师傅|徒弟|同事|上级|下级|下属|领导|客户|朋友|伙伴|搭档|负责人|对接人|老师|学生|对手|邻居|队友)/u.test(s)) return false;
  // 「在评审中坚持门禁必须亲手执行」这类「场景 + 主语 + 谓语」的整句陈述同理：
  // 句子越长越像事件描述，不是对象。带「在/于…坚持/要求/指出」的就是陈述句。
  if (/(?:在|于)[^，。；]{0,10}(?:坚持|要求|指出|强调|表示|认为|觉得|希望|批评|责问|催)/u.test(s)) return false;
  // 占位名（「用户（姓名未提供）」）不是人：拿它当对象，等于把渠道的缺省值写进心境。
  if (/(?:姓名未提供|名称未提供|未知用户|（未知）|\(unknown\))/iu.test(s)) return false;
  // 只有说话框、没有说话内容：「你说」「我说过」「他刚才讲」不是原因——它指的是对话本身，
  // 换一句对话就失效（生产实测心境行写成「因为「你说」正在消退」，原因是空的）。
  if (/^(?:我|你|他|她|咱|咱们|用户|对方)(?:刚才|刚刚|先前)?(?:回答|说|讲|问|回|答)(?:过|了|道)?$/u.test(s)) return false;
  // A16：元话语标签（反思结论 / 复盘摘要 / 会议纪要）描述的是「怎么产出的」，不是原因。
  if (/^(?:反思|复盘|总结|摘要|结论|记录|纪要|回顾|洞察|分析)(?:结论|摘要|记录|纪要|总结)?$/u.test(s)) return false;
  // A16：以「用户」起头是 L1 摘要器的第三人称写法（卡上一律称「你」），不是对象。
  if (/^用户/u.test(s)) return false;
  // r6a2：语气词/应答词/编码残片不是情境——「算了」「收到」「改吧」当原因，
  // 心境行会变成对一句口头语的长期偏见。
  if (/^(?:算(?:了|啦)|好(?:的|吧|啊|呀|嘞)|行(?:吧|啊|了)?|可以了?|收到|明白|知道了|了解|嗯+|哦+|噢+|啊+|呀|哈+|嘿+|等下|等等|稍等|没事|随你|都行|随便|改吧|继续)$/u.test(s)) return false;
  return survivesProjectSwap(s);
}

/** 供外部（如测试/回放）比较两段情绪朝向是否一致。 */
export function sameValenceDirection(a: number, b: number): boolean {
  return Math.sign(a) === Math.sign(b) || Math.abs(a) < 0.1 || Math.abs(b) < 0.1;
}

export { cosine };
