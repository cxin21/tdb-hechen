/**
 * desire（「她最近在往哪儿使劲」）的词面判据 I1–I8（ADR-0041）。
 *
 * 为什么在 soul 侧再做一遍，而不是改 L1 的抽取提示词：L1 的分类是给**事件池**用的
 * （这类句子会被切成 episodic / instruction），改 L1 会连带改变事件池分布与槽位判读的输入。
 * 这里只做第二次派生：同一批 episode 原话按八条判据过一遍，过了才成为一条 desire。
 *
 * 判据全是确定性字符串判断，没有相似度阈值——同一句话只有一个答案，重跑不变。
 * 判据的取舍（为什么是这八条、I2 为什么不挡「它」）写在 ADR-0041。
 */
import { stripEnvelope } from "./goals.js";

/**
 * 一条 desire 能被整句引用的上限。
 * 超了就不记，而不是截断：注入面要引用「逐字原话」，截一半的句子既不是原话也不好读，
 * 与 soul-prompt 的 fitSoulPrompt 同一条规矩（整行丢，绝不切半句）。
 */
export const INTENT_QUOTE_MAX_CHARS = 56;

/** 八条判据的编号（测试与日志按它对齐）。 */
export type IntentPredicateId = "I1" | "I2" | "I3" | "I4" | "I5" | "I6" | "I7" | "I8";

export interface IntentProbe {
  /** 整句（去掉句末标点），多数判据看它。 */
  sentence: string;
  /** 整句的原始形态（保留句末问号/感叹号）；I7 必须看它，否则「我想这样吗？」会被断句吞掉问号。 */
  marked: string;
  /** 逐字原话（必须能在 source 里逐字找到）。 */
  quote: string;
  /** 去信封后的原文。 */
  source: string;
}

export interface IntentPredicate {
  id: IntentPredicateId;
  /** 这条在挡什么（写进测试名与报告，不写进注入面）。 */
  why: string;
  check: (probe: IntentProbe) => boolean;
}

/** I1：第一人称。她自己的方向才叫她的方向。 */
const FIRST_PERSON = /(?:我|咱)/u;
/**
 * I2：宾语不得是第二/第三人称——那是对别人说的话（承诺、请求、转述），不是她的方向。
 * 「它」不在禁用表里：它指物（「把它收干净」），不构成「对别人说」。
 */
const OTHER_PERSON = /(?:你|您|他|她|人家|对方|各位|诸位)/u;
/** I3：将来指向词。没有它就只是描述当下。 */
const FUTURE_WORD = /(?:打算|准备|想|接下来|以后|下次|将来|往后|回头|我要)/u;
/** I4：承诺词。带承诺的句子目标层已经记成 commitment，这里不再重复一条。 */
const PROMISE_WORD = /(?:答应|保证|承诺|许诺|发誓|一言为定|包在我身上|我会给你|说好了)/u;
/** I5：计划词。带步骤的是 plan（目标层已记），desire 只记方向。 */
const PLAN_WORD = /(?:第[一二三四五六七八九十]步|首先|然后|接着|步骤|排期|时间表|先[^。！？；;]{0,12}再)/u;
/** I6：撤回词。撤回了就不该继续当「还在使劲」。 */
const RETRACT_WORD = /(?:算了|不弄了|不做了|不搞了|不干了|不打算|不想了|不想再|不再想|不准备|放弃|拉倒|搁置)/u;

/** 供撤回判定复用（intent-maintenance 扫后续事件时用同一个词表）。 */
export function hasRetraction(text: string | null | undefined): boolean {
  return RETRACT_WORD.test(String(text ?? ""));
}

/** 八条判据，按编号顺序；全部 true 才算一条 desire。 */
export const INTENT_PREDICATES: readonly IntentPredicate[] = [
  { id: "I1", why: "第一人称", check: (p) => FIRST_PERSON.test(p.sentence) },
  { id: "I2", why: "宾语不是第二/第三人称", check: (p) => !OTHER_PERSON.test(p.sentence) },
  { id: "I3", why: "有将来指向词", check: (p) => FUTURE_WORD.test(p.sentence) },
  { id: "I4", why: "不含承诺词", check: (p) => !PROMISE_WORD.test(p.sentence) },
  { id: "I5", why: "不含计划词", check: (p) => !PLAN_WORD.test(p.sentence) },
  { id: "I6", why: "不含撤回词", check: (p) => !RETRACT_WORD.test(p.sentence) },
  {
    id: "I7",
    why: "非疑问句",
    check: (p) => !/[？?]/u.test(p.marked) && !/(?:吗|么|呢)\s*$/u.test(p.sentence),
  },
  { id: "I8", why: "有逐字 quote", check: (p) => p.quote !== "" && p.source.includes(p.quote) },
];

/**
 * 第一句（保留句末标点）：判据要看问号，所以不能像 goals.ts 的 firstSentence 那样把标点当分隔符丢掉。
 * 只认中日韩句末符与 ASCII 的 ?!;，与 goals.ts 同一套断句符。
 */
export function firstSentenceWithMark(text: string): string {
  const s = String(text ?? "").trim();
  if (s === "") return "";
  const m = /^[^。！？；;!?]*[。！？；;!?]?/u.exec(s);
  return (m === null ? s : m[0]).trim();
}

/** 句末标点（引用时去掉，避免「「…。」」两层句号）。 */
function trimTailMark(sentence: string): string {
  return sentence.replace(/[。！？；;!?，,、\s]+$/u, "").trim();
}

export type IntentReject = "empty" | "too_long" | IntentPredicateId;

export interface IntentSentence {
  ok: boolean;
  /** 整句（去句末标点）；作为 goal.title 落库，注入时逐字引用它。 */
  sentence: string;
  quote: string;
  /** 第一条没过的判据（ok=true 时 null）。 */
  rejectedBy: IntentReject | null;
  /** 所有没过的判据（诊断/日志用，不进注入面）。 */
  failed: IntentPredicateId[];
}

function reject(sentence: string, quote: string, by: IntentReject, failed: IntentPredicateId[] = []): IntentSentence {
  return { ok: false, sentence, quote, rejectedBy: by, failed };
}

/**
 * 从一段原文里取一条 desire；不满足 I1–I8 任一条就返回 ok=false。
 * 纯函数：不读库、不看时钟。
 */
export function extractDesireSentence(raw: string | null | undefined): IntentSentence {
  const source = stripEnvelope(String(raw ?? ""));
  if (source === "") return reject("", "", "empty");
  const marked = firstSentenceWithMark(source);
  const sentence = trimTailMark(marked);
  if (sentence === "") return reject("", "", "empty");
  if (sentence.length > INTENT_QUOTE_MAX_CHARS) return reject(sentence, sentence, "too_long");
  const probe: IntentProbe = { sentence, marked, quote: sentence, source };
  const failed: IntentPredicateId[] = [];
  for (const predicate of INTENT_PREDICATES) {
    if (!predicate.check(probe)) failed.push(predicate.id);
  }
  if (failed.length > 0) return reject(sentence, sentence, failed[0]!, failed);
  return { ok: true, sentence, quote: sentence, rejectedBy: null, failed: [] };
}
