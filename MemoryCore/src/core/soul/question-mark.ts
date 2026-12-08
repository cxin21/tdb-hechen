/**
 * 问句判据（确定性闭集）：一句话是不是在问他事。
 *
 * 为什么单独成文件：这条判据现在有两个消费者——
 *  1. 欠着的回答（missed-answer.ts）：他问过、我没接上，此刻要不要提；
 *  2. 事件分类兜底（episode.ts）：十五张标记表全落空时，问句也要成为事件，
 *     否则「对账脚本你到底什么时候给我？」这类普通问句永远进不了事件层，
 *     欠答能力在生产上只对恰好命中词表的问句生效（ADR-0054 语料级评测实证）。
 *
 * 放这里而不是放进 episode.ts：episode 是更底层的事件层，让它反向 import 一个注入面模块
 * （missed-answer）迟早成环；两边都只依赖这个零依赖的小文件最稳。
 */

/** 只看近两周的问句值得提；更久的补答已经不合时宜——这个窗由调用方决定，这里只管判句。 */
export const MISSED_QUESTION_MIN_CHARS = 6;

/** 超过这个字数就不是「一句话」，多是粘贴的文档/日志。 */
export const MISSED_QUESTION_MAX_CHARS = 60;

/** 问句标记（闭集，确定性）：问号优先，没有问号时看这些词。 */
export const QUESTION_MARKS = [
  "？",
  "?",
  "吗",
  "怎么",
  "为什么",
  "什么",
  "哪",
  "多少",
  "多久",
  "如何",
  "是不是",
  "能不能",
  "要不要",
  "有没有",
] as const;

function oneLine(text: string): string {
  return String(text ?? "").replace(/\s+/gu, " ").trim();
}

/** 这句话是不是在问事。字数窗内 + 命中问句标记之一。 */
export function isQuestion(text: string): boolean {
  const line = oneLine(text);
  const chars = [...line].length;
  if (chars < MISSED_QUESTION_MIN_CHARS || chars > MISSED_QUESTION_MAX_CHARS) return false;
  return QUESTION_MARKS.some((mark) => line.includes(mark));
}
