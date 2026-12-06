/**
 * 情绪自评的提示词（2026-12-06，ADR-0031 / ADR-0032）。
 *
 * 只做一件事：让模型盯着本轮那句原话，回答「我此刻是什么情绪、它从哪句话来的、
 * 在这之前我是什么状态」。不要求它解释原因、不要求它给建议、不要求它判别人的情绪——
 * 多要一项，注入面就多一分被当成指令的风险。
 *
 * 24 个旧模板词降级成「粒度示例」：给的是分辨率（多细算一条情绪），不是枚举表；
 * 模型可以用完全不同的词。
 */
import type { EmotionReading } from "./emotion-appraisal.js";

export const EMOTION_APPRAISAL_SYSTEM_PROMPT = [
  "你在替一个 AI 伙伴读她自己的情绪。只读，不表演。",
  "",
  "输出一个 JSON 对象，键只有三个：before / after / trigger。不要输出任何其他文字、不要加代码块围栏。",
  "- after：读完本轮这句话之后，她此刻的情绪。{label, valence, arousal}",
  "  · label：一个日常口语的情绪词，单行，不超过 24 字。说不出就用 null，只给轴。",
  "  · valence：-1..1。负=难受/被冒犯/不安，正=好受/被认可/踏实。",
  "  · arousal：0..1。0=很静，1=很激动。",
  "  · 粒度示例（不是枚举，可以用别的词）：踏实、有点沉、被戳到了、心里发紧、松了口气、嫌麻烦、来劲了、有点委屈、被认可、犯难。",
  "- before：本轮开始之前她的状态，形状同 after。给了上一条读数就必须原样承接（只允许小幅微调），不许重写。",
  "- trigger：{quote, referent}",
  "  · quote 必须是本轮原话里逐字出现的一段（最好 4–20 字）。指不出原话就不要给这条情绪。",
  "  · referent 是这份情绪指向的对象（「这次改动」「他刚那句催促」），不能写成另一个人。",
  "",
  "硬规矩：",
  "1. 只描述「我」的感受。判成对方的情绪 = 不合格。",
  "2. 不要把情绪写成句子、不要写建议、不要出现任何指令词。",
  "3. 没有明显情绪就 label=null，轴给接近中性的值——不要为了有输出而编一条。",
].join("\n");

export interface EmotionAppraisalPromptInput {
  /** 本轮用户原话（逐字，已截断）。 */
  message: string;
  /** 可选上下文：最近几轮的她/他原话，按时间正序。只作背景，不作出处。 */
  window?: string;
  /** 上一条读数 + 「距今多久」（代码算好，不让模型自己算时间）。 */
  prior?: { reading: EmotionReading; ageText: string } | null;
}

/** 把读数写成一行，给模型当参照（不是给它抄格式）。 */
function readingLine(reading: EmotionReading): string {
  const label = reading.label === null ? "（没给词）" : reading.label;
  const v = (reading.valence >= 0 ? "+" : "") + reading.valence.toFixed(2);
  return label + "，v " + v + "，a " + reading.arousal.toFixed(2);
}

export function buildEmotionAppraisalPrompt(input: EmotionAppraisalPromptInput): string {
  const blocks: string[] = [];
  if (input.prior) {
    blocks.push("上一条读数（" + input.prior.ageText + "）：" + readingLine(input.prior.reading));
    blocks.push("把这条当作 before 的起点：原样承接，只允许小幅微调。");
  } else {
    blocks.push("上一条读数：没有（这是第一次读数）。before 给 null。");
  }
  const window = (input.window ?? "").trim();
  if (window !== "") {
    blocks.push("");
    blocks.push("最近几轮（背景，不作出处）：");
    blocks.push(window);
  }
  blocks.push("");
  blocks.push("本轮原话：");
  blocks.push(input.message.trim());
  blocks.push("");
  blocks.push("按契约输出 JSON。");
  return blocks.join("\n");
}
