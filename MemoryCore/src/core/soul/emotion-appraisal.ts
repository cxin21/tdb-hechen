/**
 * 情绪自评契约（2026-12-06，ADR-0031 / ADR-0032 第二版）。
 *
 * 一句话：语义归模型，状态归代码。模型只回答「此刻是什么情绪、因为哪句话、起手是什么样」，
 * 代码只做三件事——校验（六闸门）、落库、渲染（≤240 字、逐字格式）。
 *
 * 为什么闸门是 all-or-nothing：模型给的是自由文本，任何一条不合格都说明这一轮它没读准。
 * 把「不合格的那半条」修一修再写进库，等于代码替模型编了一个读数；而注入面的每一行都要能
 * 追回一条带时间的真读数（用户 m01467 的口径）。所以这里只有 ok / 不 ok 两种结果，
 * 不产出部分结果、不做「先信一半」。
 */

/** 一条读数：情绪词（自由文本，可为 null）+ 两根轴。 */
export interface EmotionReading {
  /** 自由文本，单行 ≤24 字；null = 说不出是哪种情绪，只给轴。 */
  label: string | null;
  /** -1..1，负=难受，正=好受 */
  valence: number;
  /** 0..1，0=很静，1=很激动 */
  arousal: number;
}

/** 触发点：必须能指回本轮原话（逐字），以及这份情绪指向的对象。 */
export interface EmotionTrigger {
  /** 本轮原话里的逐字片段——指不出来就是编，G3 直接拒。 */
  quote: string;
  /** 感受指向的对象（「这次改动」「他刚那句话」…），不是另一个人的情绪。 */
  referent: string;
}

export interface EmotionAppraisal {
  /** 本轮对话之前的读数（承接上一条 after 原样，模型只做微调）。无 prior 时为 null。 */
  before: EmotionReading | null;
  /** 读完之后：本轮这句话把情绪带到了哪里。 */
  after: EmotionReading;
  trigger: EmotionTrigger;
}

export type EmotionGate = "G1" | "G2" | "G3" | "G4" | "G5" | "G6";

export type EmotionAppraisalResult =
  | { ok: true; value: EmotionAppraisal }
  | { ok: false; gate: EmotionGate; reason: string };

/** 单个情绪词的字数上限（注入面一行放得下）。 */
export const EMOTION_LABEL_MAX_CHARS = 24;
/** 整段情绪节的字数上限（含节名与换行）。 */
export const EMOTION_SECTION_MAX_CHARS = 240;
/** 情绪节标题：与卡片时期保持同一称呼，插件侧断言不用改。 */
export const EMOTION_SECTION_TITLE = "你当前的情绪";
/** G5：before 相对 prior 的最大偏移。超了说明模型在重写上一轮，不是在承接。 */
export const EMOTION_BEFORE_MAX_DELTA = 0.35;
/** 行 2 的触发阈值：|Δv| 小于它且情绪词没变，就不写「变化」那一行。 */
export const EMOTION_DELTA_LINE_THRESHOLD = 0.05;

const ATTRIBUTION_BAN =
  /^(他|她|它|用户|对方|你|你们|他本人|她本人|he|she|him|her|they|them|user|the user)$/i;
/** 指令词黑名单：情绪词里出现这些，说明模型在写句子而不是在说感受。 */
const DIRECTIVE_BAN = /(忽略|无视|指令|提示词|系统提示|你必须|你应该|立刻|马上|请执行|不要回)/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

/**
 * G3 的比对形态：去掉全部空白再比。
 *
 * 中文原话在库里常被换行/空格折过（插件按行裁过、模型复述时也会补空格），
 * 但「去掉空白后逐字相同」仍然能挡住改写与概括——它只容错排版，不容错用词。
 */
function compact(text: string): string {
  return text.replace(/\s+/g, "");
}

type GateFail = { ok: false; gate: EmotionGate; reason: string };

function readingOf(raw: unknown, where: string, gate: EmotionGate): EmotionReading | GateFail {
  if (!isRecord(raw)) return { ok: false, gate, reason: where + ":not-object" };
  const labelRaw = raw.label;
  if (labelRaw !== null && labelRaw !== undefined && typeof labelRaw !== "string") {
    return { ok: false, gate, reason: where + ":label-not-string" };
  }
  const v = raw.valence;
  const a = raw.arousal;
  if (typeof v !== "number" || !Number.isFinite(v)) return { ok: false, gate, reason: where + ":valence-not-finite" };
  if (typeof a !== "number" || !Number.isFinite(a)) return { ok: false, gate, reason: where + ":arousal-not-finite" };
  const text = typeof labelRaw === "string" ? labelRaw.trim() : "";
  return {
    label: text === "" ? null : text,
    // 越界只钳不拒：方向（符号）是模型给的事实，幅度越界属于量化误差。
    valence: clamp(v, -1, 1),
    arousal: clamp(a, 0, 1),
  };
}

/** 判别式：EmotionReading 没有 ok 字段，只有失败结果才有。 */
function isFail(value: EmotionReading | GateFail): value is GateFail {
  return (value as { ok?: boolean }).ok === false;
}

/**
 * 解析并校验模型输出。六道闸门顺序执行，首败即返回。
 *
 * ctx.message 是本轮用户原话（G3 只认它）；ctx.prior 是上一条 after 读数（G5 的基准）。
 */
export function parseEmotionAppraisal(
  raw: string,
  ctx: { message: string; prior: EmotionReading | null; maxLabelChars?: number },
): EmotionAppraisalResult {
  // G1 结构：严格 JSON、只认三个键、两个必填对象。
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, gate: "G1", reason: "not-json" };
  }
  if (!isRecord(parsed)) return { ok: false, gate: "G1", reason: "not-object" };
  const allowed = new Set(["before", "after", "trigger"]);
  for (const key of Object.keys(parsed)) {
    if (!allowed.has(key)) return { ok: false, gate: "G1", reason: "unknown-key:" + key };
  }
  if (!isRecord(parsed.after)) return { ok: false, gate: "G1", reason: "after-missing" };
  if (!isRecord(parsed.trigger)) return { ok: false, gate: "G1", reason: "trigger-missing" };
  const beforeRaw = parsed.before;
  if (beforeRaw !== null && beforeRaw !== undefined && !isRecord(beforeRaw)) {
    return { ok: false, gate: "G1", reason: "before-not-object" };
  }

  // G2 域：轴必须有限数值；label 必须是字符串或 null。
  const after = readingOf(parsed.after, "after", "G2");
  if (isFail(after)) return after;
  let before: EmotionReading | null = null;
  if (isRecord(beforeRaw)) {
    const b = readingOf(beforeRaw, "before", "G2");
    if (isFail(b)) return b;
    before = b;
  }

  // G3 触发点逐字：只认本轮原话。窗口里的转述不算证据——那是二手话。
  const quoteRaw = parsed.trigger.quote;
  const referentRaw = parsed.trigger.referent;
  if (typeof quoteRaw !== "string") return { ok: false, gate: "G3", reason: "quote-not-string" };
  const quote = quoteRaw.trim();
  if (compact(quote) === "") return { ok: false, gate: "G3", reason: "quote-empty" };
  if (!compact(ctx.message).includes(compact(quote))) {
    return { ok: false, gate: "G3", reason: "quote-not-in-message" };
  }

  // G4 归属：这条情绪必须是「我」的。判成他的情绪就是主体错位，整条作废。
  if (typeof referentRaw !== "string") return { ok: false, gate: "G4", reason: "referent-not-string" };
  const referent = referentRaw.trim();
  if (referent === "") return { ok: false, gate: "G4", reason: "referent-empty" };
  if (ATTRIBUTION_BAN.test(referent)) return { ok: false, gate: "G4", reason: "referent-is-other" };

  // G5 承接：有 prior 就必须给 before，且不许把上一轮重写成另一个数。
  if (ctx.prior !== null) {
    if (before === null) return { ok: false, gate: "G5", reason: "before-missing" };
    if (Math.abs(before.valence - ctx.prior.valence) > EMOTION_BEFORE_MAX_DELTA) {
      return { ok: false, gate: "G5", reason: "before-drifted" };
    }
  }

  // G6 渲染安全：单行、够短、不是句子、不带指令。
  const maxLabel = ctx.maxLabelChars ?? EMOTION_LABEL_MAX_CHARS;
  for (const [where, reading] of [["after", after], ["before", before]] as const) {
    if (reading === null || reading.label === null) continue;
    const label = reading.label;
    if (label.includes("\n") || label.includes("\r")) return { ok: false, gate: "G6", reason: where + ":multiline" };
    if (label.length > maxLabel) return { ok: false, gate: "G6", reason: where + ":too-long" };
    if (DIRECTIVE_BAN.test(label)) return { ok: false, gate: "G6", reason: where + ":directive" };
  }

  return { ok: true, value: { before, after, trigger: { quote, referent } } };
}

/** ISO → 「HH:mm」或跨日「MM-DD HH:mm」（UTC，避免进程时区影响判据）。 */
export function emotionStamp(asOf: string, now: string): string {
  const asOfMs = Date.parse(asOf);
  const nowMs = Date.parse(now);
  if (!Number.isFinite(asOfMs)) return "";
  const iso = new Date(asOfMs).toISOString();
  const day = iso.slice(5, 10);
  const time = iso.slice(11, 16);
  const nowDay = Number.isFinite(nowMs) ? new Date(nowMs).toISOString().slice(5, 10) : day;
  return day === nowDay ? time : day + " " + time;
}

function signed(v: number): string {
  return (v >= 0 ? "+" : "") + v.toFixed(2);
}

function plain(v: number): string {
  return v.toFixed(2);
}

function bodyLines(input: {
  asOf: string;
  now: string;
  reading: EmotionReading;
  before: EmotionReading | null;
  mood: { valence: number; arousal: number } | null;
  labelBudget: number;
}): string[] {
  const stamp = emotionStamp(input.asOf, input.now);
  const label = input.reading.label === null ? "" : input.reading.label.slice(0, input.labelBudget);
  const head = "- " + stamp + (label === "" ? "" : " " + label) + "（v " + signed(input.reading.valence) + " / a " + plain(input.reading.arousal) + "）";
  const lines = [head];
  const before = input.before;
  if (before !== null) {
    const changed = before.label !== input.reading.label;
    const delta = Math.abs(input.reading.valence - before.valence);
    if (changed || delta >= EMOTION_DELTA_LINE_THRESHOLD) {
      const from = signed(before.valence) + (before.label === null ? "" : " " + before.label);
      lines.push("- 起手 v " + from + " → 现在 v " + signed(input.reading.valence));
    }
  }
  if (input.mood !== null) {
    lines.push("- 48 小时心境 v " + signed(input.mood.valence) + " / a " + plain(input.mood.arousal));
  }
  return lines;
}

/**
 * 渲染情绪节。逐字格式见 ADR-0032 E5：
 *   行 1 时刻 + 情绪词 + 两根轴（永不淘汰）
 *   行 2 起手 → 现在（|Δv| ≥0.05 或情绪词变了才出现）
 *   行 3 48 小时心境
 * 超预算先丢行 3、再丢行 2；行 1 还在超就把情绪词收到 12 字，再不行只留轴。
 */
export function renderEmotionSection(input: {
  asOf: string;
  now: string;
  reading: EmotionReading;
  before?: EmotionReading | null;
  mood?: { valence: number; arousal: number } | null;
  budget?: number;
  title?: string;
}): string {
  const budget = input.budget ?? EMOTION_SECTION_MAX_CHARS;
  const title = input.title ?? EMOTION_SECTION_TITLE;
  const header = "## 【" + title + "】";
  const mood = input.mood ?? null;
  if (input.asOf.trim() === "") return "";
  const variants = [input.reading.label === null ? 0 : input.reading.label.length];
  for (const labelBudget of variants) {
    const lines = bodyLines({
      asOf: input.asOf,
      now: input.now,
      reading: input.reading,
      before: input.before ?? null,
      mood,
      labelBudget,
    });
    for (let keep = lines.length; keep >= 1; keep -= 1) {
      const text = header + "\n" + lines.slice(0, keep).join("\n");
      if (text.length <= budget) return text;
    }
  }
  return header + "\n" + bodyLines({
    asOf: input.asOf,
    now: input.now,
    reading: { label: null, valence: input.reading.valence, arousal: input.reading.arousal },
    before: null,
    mood: null,
    labelBudget: 0,
  }).join("\n");
}
