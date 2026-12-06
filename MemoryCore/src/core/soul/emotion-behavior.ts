/**
 * P5（2026-11-24）：情绪 → 状态。取代 P3 的「情绪 → 四句行为模板」。
 *
 * 为什么换掉：P3 那一版把心情翻成四句固定指令（「被夸的时候先嘴硬一句」「这会儿心里压着事…」），
 * 模型读到的是「这一轮该演哪一种」，于是 109 条真实回复里每一轮都是同一套「接住 + 陪着」——
 * 逗号段固定两段、开口字集中在「诶/嗯/那」、问句 3/109。四句模板不是她此刻的样子，是四种角色扮演。
 *
 * 这一版只做两件事：
 * ① 把 valence / arousal 连续量翻成**一句心情词**（「心里挺暖」「有点沉」），给处境行用；
 * ② 给出**句式形状**（最多几句、句尾松不松），由唤醒度与偏离直接调制，不再查「姿态 → 句子」表。
 *
 * 仍然保留 stance / initiative / tone 三个离散值：它们是给编排层判「这一轮该不该我先开口」用的，
 * 不进正文，也不再有对应的句子模板（ADR-0030 D4）。
 */
/** 五种姿态。neutral 是常态。 */
export type EmotionStance = "deny" | "withdraw" | "share" | "refuse" | "neutral";

/** 主动性。ask 是旧口径（先问再动），act 是先做，withdraw 是收回去等。 */
export type EmotionInitiative = "ask" | "act" | "withdraw";

/** 句式形状：由连续量直接调制，不查表。 */
export interface EmotionShape {
  /** 这一轮最多说几句话（1–3）。唤醒高时压到 1，回暖时给 3。 */
  clauses: number;
  /** 句尾松不松（松 = 可以不收标点、可以拖一个尾巴）。 */
  loose: boolean;
}

export interface EmotionBehavior {
  kind: EmotionStance;
  initiative: EmotionInitiative;
  tone: "warm" | "terse" | "neutral";
  /** 心情一句（词，不是指令）。中性且没有偏离时为空串。 */
  mood: string;
  shape: EmotionShape;
}

/** 收回状态的进入/退出阈值：进入用 -0.25，退出用 -0.05（滞回，避免在边界来回翻）。 */
export const WITHDRAW_ENTER_DEVIATION = -0.25;
export const WITHDRAW_EXIT_DEVIATION = -0.05;
/** 恢复后多久算「冷落过」：短于这个时长只是这一轮不高兴，不需要「主动找话」这种补救动作。 */
export const RECONNECT_AFTER_HOURS = 2;

/**
 * 负面标签 → 收回；害羞 → 嘴硬否认；正向 → 分享；恼火/烦躁 → 可以拒绝。
 *
 * 取舍：同一个标签只落一个姿态，不叠加。恼火时既要拒绝又要分享是矛盾的，
 * 优先级按「对关系的影响」排：收回 > 拒绝 > 否认 > 分享。
 */
const STANCE_BY_LABEL: Record<string, EmotionStance> = {
  害羞: "deny",
  尴尬: "deny",
  失望: "withdraw",
  委屈: "withdraw",
  失落: "withdraw",
  难过: "withdraw",
  愧疚: "withdraw",
  不安: "withdraw",
  悬着: "withdraw",
  恼火: "refuse",
  烦躁: "refuse",
  开心: "share",
  振奋: "share",
  欣慰: "share",
  自豪: "share",
  感激: "share",
  安心: "share",
  释然: "share",
  踏实: "share",
  笃定: "share",
  平静: "neutral",
  意外: "neutral",
  无奈: "neutral",
  同情: "neutral",
  着急: "neutral",
};

const INITIATIVE_BY_STANCE: Record<EmotionStance, EmotionInitiative> = {
  deny: "act",
  withdraw: "withdraw",
  share: "act",
  refuse: "ask",
  neutral: "act",
};

const TONE_BY_STANCE: Record<EmotionStance, EmotionBehavior["tone"]> = {
  deny: "warm",
  withdraw: "terse",
  share: "warm",
  refuse: "terse",
  neutral: "neutral",
};

/**
 * 心情词：只看偏离（相对基线）与唤醒度，不看标签。
 *
 * 为什么不用标签：标签是上一次 appraisal 落下的名字，之后心境按半衰期收敛，
 * 名字会与此刻的数值打架（标签「平静」而偏离 -0.4 就是账本还没重算）。
 * 心情词必须与数值同源，否则处境行会写出「心里挺暖」而 tone 是 terse。
 */
function moodWordFor(deviation: number, arousal: number): string {
  const hot = Number.isFinite(arousal) && arousal >= 0.6;
  if (deviation >= 0.45) return hot ? "人有点扬起来" : "心里是亮的";
  if (deviation >= 0.25) return hot ? "有点按不住高兴" : "心里挺暖";
  if (deviation >= 0.1) return "心里松一点";
  if (deviation <= -0.45) return hot ? "心里堵得慌" : "心里很沉";
  if (deviation <= -0.25) return hot ? "心里发紧" : "有点沉";
  if (deviation <= -0.1) return "有点没劲";
  return "";
}

/**
 * 句式形状：唤醒高压句数（急了话短），回暖给三句（愿意多说），沉下去压到一句半。
 * 这里只给上限，不规定内容——内容由她此刻的处境决定。
 */
function shapeFor(deviation: number, arousal: number): EmotionShape {
  const hot = Number.isFinite(arousal) && arousal >= 0.6;
  const clauses = hot ? 1 : deviation >= 0.25 ? 3 : deviation <= -0.25 ? 1 : 2;
  return { clauses, loose: deviation >= 0.1 };
}

export interface EmotionBehaviorInput {
  /** 当前心境标签（emotion.ts 的 EMOTION_LABELS 之一，或 moodLabel 派生档）。 */
  label?: string | null;
  /** 当前心境值 -1..1。 */
  valence: number;
  /** 基线（soul_state 的 baseline；没有时按 0）。 */
  baselineValence?: number;
  /** 唤醒度 0..1（soul_state.arousal）；缺省按 0.3 处理。 */
  arousal?: number;
  /** 强度 0..1；强度过低（<0.05）不算情绪，不写任何东西。 */
  intensity?: number;
}

/**
 * 心境 → 状态。返回 null 表示「没有值得写下来的情绪」，调用方不加任何字。
 *
 * 强度门：0.05（与 EMOTION_EXPIRY_INTENSITY 同档）。低于它说明情绪已经衰完，
 * 这时还写「心里有点沉」就是拿旧账当现场。
 */
export function behaviorFromMood(input: EmotionBehaviorInput): EmotionBehavior | null {
  const label = String(input.label ?? "").trim();
  if (label === "") return null;
  const intensity = input.intensity;
  if (intensity !== undefined && (!Number.isFinite(intensity) || intensity < 0.05)) return null;
  const base = input.baselineValence ?? 0;
  const valence = Number.isFinite(input.valence) ? input.valence : 0;
  const deviation = valence - base;
  const arousal = Number.isFinite(input.arousal) ? Number(input.arousal) : 0.3;

  let stance = STANCE_BY_LABEL[label] ?? "neutral";
  // 标签与实际偏离打架时以偏离为准：
  // 「平静」但 valence 掉到 -0.25 以下，是账本还没重算标签，不能因此当没事发生。
  if (stance === "neutral" && deviation <= WITHDRAW_ENTER_DEVIATION) stance = "withdraw";
  if (stance === "share" && deviation <= WITHDRAW_ENTER_DEVIATION) stance = "withdraw";
  return {
    kind: stance,
    initiative: INITIATIVE_BY_STANCE[stance],
    tone: TONE_BY_STANCE[stance],
    mood: moodWordFor(deviation, arousal),
    shape: shapeFor(deviation, arousal),
  };
}

/**
 * 「冷落过之后该主动找话了吗」。
 *
 * 只在两个条件同时成立时返回 true：
 *  ① 上一次的心境在收回区（deviation ≤ -0.25）；
 *  ② 这一次已经回到 -0.05 以上（滞回，避免在边界抖动）。
 * 时长由调用方判（lastInteractionAt），这一层只做纯计算，不读时钟。
 */
export function shouldReconnect(previousDeviation: number, currentDeviation: number): boolean {
  if (!Number.isFinite(previousDeviation) || !Number.isFinite(currentDeviation)) return false;
  return previousDeviation <= WITHDRAW_ENTER_DEVIATION && currentDeviation >= WITHDRAW_EXIT_DEVIATION;
}

/** 标签是否属于「负向且需要收着」的一档（供调用方筛选，不参与渲染）。 */
export function isWithdrawLabel(label: string): boolean {
  return STANCE_BY_LABEL[String(label ?? "").trim()] === "withdraw";
}
