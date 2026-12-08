/**
 * 欠着的回答：他问过一句话，我后面没接上。
 *
 * 为什么这条值得进注入面：模型每轮只看见当下的对话，看不见「他上一轮问了个问题、我顺着别的说下去了」。
 * 人会记得自己欠一个答复，并且在话题再回来时补上——这是「有连续性」与「每轮从零开始」的分界。
 *
 * 只给数据：他的原话 + 时刻 + 事实「后面没有我的回答」。不写「我太敷衍了」这类自责判词，
 * 也不写「你怎么不早说」——怎么处置由模型自己定（用户 m01467 同一口径）。
 *
 * 判据取向是「宁可漏，不可错判」：把「已答」判得松（共享任意一个二字词就算接过话），
 * 因为错判成「没答」会让尾巴念一句不存在的话，比漏掉严重。
 */
import type { SoulEpisode } from "./types.js";
import { behaviorBigrams, behaviorStamp } from "./behavior-evidence.js";

/** 只看近 14 天：两周前的问句此刻补答已经不合时宜。 */
export const MISSED_ANSWER_WINDOW_DAYS = 14;
export const MISSED_ANSWER_MAX_LINES = 1;
export const MISSED_QUESTION_MIN_CHARS = 6;
export const MISSED_QUESTION_MAX_CHARS = 60;
export const MISSED_LINE_MAX_CHARS = 200;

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

export interface MissedAnswer {
  /** 问句本身（逐字，≤60 字）。 */
  question: string;
  at: string;
  episodeId: string;
}

export interface SelectMissedAnswersOptions {
  now: string;
  limit?: number;
  windowDays?: number;
}

function oneLine(text: string): string {
  return String(text ?? "").replace(/\s+/gu, " ").trim();
}

/** 这句话是不是在问事。 */
export function isQuestion(text: string): boolean {
  const line = oneLine(text);
  const chars = [...line].length;
  if (chars < MISSED_QUESTION_MIN_CHARS || chars > MISSED_QUESTION_MAX_CHARS) return false;
  return QUESTION_MARKS.some((mark) => line.includes(mark));
}

function clipQuestion(raw: string | null | undefined): string {
  const line = [...oneLine(raw ?? "")];
  return line.length > MISSED_QUESTION_MAX_CHARS ? line.slice(0, MISSED_QUESTION_MAX_CHARS).join("") : line.join("");
}

interface TimedEpisode {
  at: string;
  atMs: number;
  episodeId: string;
  role: string;
  text: string;
  /** 同一事件里「我的下一条回复首句/全文」——最强、最省的「已答」证据。 */
  reply: string;
  words: Set<string>;
}

function collect(episodes: ReadonlyArray<SoulEpisode>): TimedEpisode[] {
  const out: TimedEpisode[] = [];
  for (const episode of episodes) {
    if (!episode || episode.archivedAt) continue;
    const atMs = Date.parse(String(episode.at ?? ""));
    if (!Number.isFinite(atMs)) continue;
    const quote = episode.quote ?? null;
    const role = oneLine(String(quote?.role ?? ""));
    const text = oneLine(String(quote?.text ?? ""));
    const reply = oneLine(
      [episode.agentStanceFull ?? episode.agentStance ?? "", episode.outcomeFull ?? episode.outcome ?? ""].join(" "),
    );
    out.push({
      at: String(episode.at ?? ""),
      atMs,
      episodeId: String(episode.episodeId ?? ""),
      role,
      text,
      reply,
      words: new Set(behaviorBigrams(text)),
    });
  }
  out.sort((a, b) => a.atMs - b.atMs || (a.episodeId < b.episodeId ? -1 : a.episodeId > b.episodeId ? 1 : 0));
  return out;
}

/** 有交集就算接过话（判据取向：宁可漏，不可错判成没答）。 */
function overlaps(words: Set<string>, other: Set<string>): boolean {
  for (const word of words) if (other.has(word)) return true;
  return false;
}

/**
 * 选出「他问过、我后面没答」的问句。纯函数：不写库、不改状态。
 * 他后来又问了一遍说明前一次已失效，只留最新一次。
 */
export function selectMissedAnswers(
  episodes: ReadonlyArray<SoulEpisode>,
  opts: SelectMissedAnswersOptions,
): MissedAnswer[] {
  const nowMs = Date.parse(opts.now);
  if (!Number.isFinite(nowMs)) return [];
  const windowDays = opts.windowDays ?? MISSED_ANSWER_WINDOW_DAYS;
  const limit = Math.max(0, opts.limit ?? MISSED_ANSWER_MAX_LINES);
  if (limit === 0) return [];

  const rows = collect(episodes);
  const found: Array<MissedAnswer & { atMs: number }> = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (row.role !== "user") continue;
    if (row.atMs > nowMs) continue; // 未来时刻不提前念
    if (nowMs - row.atMs > windowDays * 86_400_000) continue;
    if (!isQuestion(row.text)) continue;
    // 已答：同一事件里我的下一条回复，或其后的我说的话里出现同一个词。
    if (overlaps(row.words, new Set(behaviorBigrams(row.reply)))) continue;
    let answered = false;
    let repeated = false;
    for (let j = i + 1; j < rows.length; j += 1) {
      const later = rows[j];
      if (!overlaps(row.words, later.words)) continue;
      if (later.role === "user") {
        repeated = true; // 他又问了一遍：前一次作废
        break;
      }
      answered = true;
      break;
    }
    if (answered || repeated) continue;
    found.push({ question: clipQuestion(row.text), at: row.at, episodeId: row.episodeId, atMs: row.atMs });
  }

  found.sort(
    (a, b) =>
      b.atMs - a.atMs ||
      (a.question < b.question ? -1 : a.question > b.question ? 1 : 0) ||
      (a.episodeId < b.episodeId ? -1 : a.episodeId > b.episodeId ? 1 : 0),
  );
  return found.slice(0, limit).map((row) => ({ question: row.question, at: row.at, episodeId: row.episodeId }));
}

/** 单行：- MM-DD HH:mm 他问过「…」，我一直没答。时刻口径与行为段一致（本机本地）。 */
export function renderMissedAnswerLine(row: MissedAnswer): string {
  const stamp = behaviorStamp(row.at);
  if (stamp === "" || row.question === "") return "";
  const line = oneLine("- " + stamp + " 他问过「" + row.question + "」，我一直没答");
  return [...line].length > MISSED_LINE_MAX_CHARS ? "" : line;
}

/** 便捷入口：整批事件 → 该念的那一行（没有就是空串）。 */
export function missedAnswerLine(
  episodes: ReadonlyArray<SoulEpisode>,
  opts: SelectMissedAnswersOptions,
): string {
  const rows = selectMissedAnswers(episodes, opts);
  return rows.length === 0 ? "" : renderMissedAnswerLine(rows[0]);
}
