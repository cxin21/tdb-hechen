/**
 * desire（「她最近在往哪儿使劲」）的派生、关闭与注入渲染（ADR-0041）。
 *
 * 与 intent-extract.ts 的分工：那是**词面判据**（一句话算不算一条方向），这里是**状态机**
 * （这条方向现在还算不算、该不该拿出来说）。判据全部确定性、不读库、不看时钟，
 * 所以同一批事件重跑得到同一份结果。
 *
 * 四条硬约定：
 *  - desire 永不 done：direction 没有「完成」这回事，只有撤回、升格、被时间冲淡。
 *    唯一的 done 是升格成 commitment（同一句话已经在承诺层记账了，这里不该再说一遍）。
 *  - 强度只由时间决定：2^(-ageDays/21)。没有「被取用就加强」——取用强化属于遗忘打分那一侧，
 *    方向不是记忆条目，说了几遍不代表更想做。
 *  - 注入只给逐字原话 + 时刻：不写「你正在努力…」这类结论（AGENTS.md 注入面铁律）。
 *  - 整节要么有行、要么整节不写：空标题比没有这一节更糟（读者会以为内容丢了）。
 */
import { behaviorBigrams } from "./behavior-evidence.js";
import { extractDesireSentence, hasRetraction } from "./intent-extract.js";
import { goalIdFor, stripEnvelope, type GoalCandidate } from "./goals.js";
import type { SoulEpisode } from "./types.js";
import type { SoulGoalRow, SoulGoalOwner } from "../store/soul-event-types.js";

/** 强度半衰期（天）：三周前的方向，说服力减半。 */
export const INTENT_STRENGTH_HALF_LIFE_DAYS = 21;

/** 超过这个年龄的 desire 既不注入也不新产（两个月没再提，就不算「最近」）。 */
export const INTENT_MAX_AGE_DAYS = 60;

/** 注入门：强度低于它就整行不提（与叙事章 0.35 同口径）。 */
export const INTENT_INJECT_MIN_STRENGTH = 0.35;

/** 注入面最多几行。 */
export const INTENT_INJECT_MAX_LINES = 2;

/** 整节字数上限（含标题）。 */
export const INTENT_SECTION_MAX_CHARS = 160;

/** 单行字数上限：超了整行丢，不切半句（与 fitSoulPrompt 同一条规矩）。 */
export const INTENT_LINE_MAX_CHARS = 76;

/** 节标题。空行时整节省略，只在这个函数里出现一次。 */
export const INTENT_SECTION_TITLE = "## 【你最近在往哪儿使劲】";

const DAY_MS = 86_400_000;

function toMs(at: string | null | undefined): number {
  const ms = Date.parse(String(at ?? ""));
  return Number.isFinite(ms) ? ms : Number.NaN;
}

/** 句子归一：只用于去重与比较，不用于展示（展示必须用逐字原文）。 */
function normalizeSentence(text: string | null | undefined): string {
  return String(text ?? "")
    .replace(/\s+/gu, "")
    .replace(/[。！？；;，,、.!?~～\s]+$/gu, "")
    .trim();
}

/** 两个句子的二字词交集大小（撤回判定用：至少共享一个词才算「说的是同一件事」）。 */
function sharedBigrams(a: string, b: string): number {
  const left = behaviorBigrams(a);
  const right = behaviorBigrams(b);
  let n = 0;
  for (const word of left) if (right.has(word)) n += 1;
  return n;
}

/** 强度：2^(-ageDays/21)。时刻不可解析返回 0（算不出来就当没有）。 */
export function intentStrength(strengthAt: string | null | undefined, now: string): number {
  const at = toMs(strengthAt);
  const nowMs = toMs(now);
  if (!Number.isFinite(at) || !Number.isFinite(nowMs)) return 0;
  const ageDays = Math.max(0, (nowMs - at) / DAY_MS);
  return Math.pow(2, -ageDays / INTENT_STRENGTH_HALF_LIFE_DAYS);
}

/** 年龄（天）；不可解析返回 Infinity（当作超龄，宁可不说）。 */
export function intentAgeDays(at: string | null | undefined, now: string): number {
  const atMs = toMs(at);
  const nowMs = toMs(now);
  if (!Number.isFinite(atMs) || !Number.isFinite(nowMs)) return Number.POSITIVE_INFINITY;
  return Math.max(0, (nowMs - atMs) / DAY_MS);
}

/** 超龄：两个月没再提就不算「最近」。 */
export function intentExpired(at: string | null | undefined, now: string): boolean {
  return intentAgeDays(at, now) > INTENT_MAX_AGE_DAYS;
}

/**
 * 从事件里派生 desire 候选（纯函数）。
 *
 * 先试 userStance 再试 agentStance，取第一条过判据的：
 *  - 出自 userStance 的归 owner="user"（这话是他说的，方向由他给出）；
 *  - 出自 agentStance 的归 owner="self"（她自己说的）。
 * 同一句（归一去重）只产一条，取最早那次——重复说同一句话不构成更强的方向。
 */
export function deriveDesires(episodes: readonly SoulEpisode[]): GoalCandidate[] {
  const out: GoalCandidate[] = [];
  const seen = new Set<string>();
  const ordered = [...(episodes ?? [])]
    .filter((ep) => ep && typeof ep.episodeId === "string" && ep.episodeId !== "")
    .sort((a, b) => {
      const am = toMs(a.at);
      const bm = toMs(b.at);
      const av = Number.isFinite(am) ? am : Number.POSITIVE_INFINITY;
      const bv = Number.isFinite(bm) ? bm : Number.POSITIVE_INFINITY;
      return av - bv || String(a.episodeId).localeCompare(String(b.episodeId));
    });
  for (const ep of ordered) {
    const fromUser = extractDesireSentence(ep.userStance);
    const pick = fromUser.ok ? fromUser : extractDesireSentence(ep.agentStance);
    if (!pick.ok) continue;
    const owner: SoulGoalOwner = fromUser.ok ? "user" : "self";
    const key = normalizeSentence(pick.sentence);
    if (key === "" || seen.has(key)) continue;
    seen.add(key);
    const at = String(ep.at ?? "");
    const title = pick.sentence;
    out.push({
      goal: {
        goal_id: goalIdFor({ kind: "desire", owner, title }),
        owner,
        kind: "desire",
        title,
        why: stripEnvelope(String(ep.title ?? "")).slice(0, 160),
        priority: 0.45,
        due_at: null,
        confidence: 0.5,
        success_criteria: "做到「" + title + "」，并把证据留在当时的会话里",
        valid_from: at,
        created_at: at,
        updated_at: at,
      },
      episodeId: String(ep.episodeId),
    });
  }
  return out;
}

/** desire 的三种结局。 */
export type DesireCloseOutcome = "abandoned" | "done";

export interface DesireCloseDecision {
  goalId: string;
  outcome: DesireCloseOutcome;
  /** 只进日志：为什么关（retracted 撤回 / promoted 升格）。 */
  reason: "retracted" | "promoted";
}

/**
 * 关闭判定（纯函数，不写库）：给出该关哪些 desire、为什么。
 *
 * 两条路径：
 *  - 撤回 retracted → abandoned：之后又有事件，带撤回词，且与这条方向共享至少一个二字词。
 *    时刻必须晚于这条方向最后一次更新：之前说的「算了」不可能是对之后才提出的方向说的。
 *  - 升格 promoted → done：同一句话已经在承诺层（kind=commitment）记了一笔，
 *    这里再说一遍就是同一件事印两处（注入面铁律）。
 *
 * 其余一律不动：没有被撤回、没有升格的 desire 只有时间能让它闭嘴。
 */
export function closeDesires(args: {
  rows: readonly SoulGoalRow[];
  episodes: readonly SoulEpisode[];
}): DesireCloseDecision[] {
  const rows = (args.rows ?? []).filter((r) => r && r.kind === "desire" && r.status === "active");
  if (rows.length === 0) return [];
  const commitments = (args.rows ?? []).filter((r) => r && r.kind === "commitment");
  const out: DesireCloseDecision[] = [];
  for (const row of rows) {
    const title = String(row.title ?? "");
    const key = normalizeSentence(title);
    if (key === "") continue;
    if (commitments.some((c) => normalizeSentence(String(c.title ?? "")) === key)) {
      out.push({ goalId: String(row.goal_id), outcome: "done", reason: "promoted" });
      continue;
    }
    const since = toMs(row.updated_at) || toMs(row.valid_from);
    const retracted = (args.episodes ?? []).some((ep) => {
      const at = toMs(ep?.at);
      if (Number.isFinite(since) && !(at > since)) return false;
      const said = String(ep?.userStance ?? "") + " " + String(ep?.agentStance ?? "");
      if (!hasRetraction(said)) return false;
      return sharedBigrams(said, title) >= 1;
    });
    if (retracted) out.push({ goalId: String(row.goal_id), outcome: "abandoned", reason: "retracted" });
  }
  return out;
}

/** 「MM-DD」：UTC 切片，与 metaStamp / 其他注入行同一口径。 */
export function intentStamp(at: string | null | undefined): string {
  const ms = toMs(at);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toISOString().slice(5, 10);
}

/** 一条能进注入面的行长什么样：「- <逐字 title>（MM-DD 你说过）」。 */
function intentLineOf(row: SoulGoalRow, stamp: string): string {
  return "- " + String(row.title ?? "") + "（" + stamp + " 你说过）";
}

/**
 * 通过门禁的行（排序后、已裁到 max）。
 *
 * 过滤：kind=desire、status=active、未超龄、强度过门、时刻可解析、行不超 76 字。
 * 排序：强度降序 → updatedAt 降序 → goal_id 升序（同分时稳，重跑不变）。
 */
function scoredIntentRows(
  rows: readonly SoulGoalRow[],
  opts: { now: string; max?: number },
): Array<{ row: SoulGoalRow; strength: number; ms: number; line: string }> {
  const now = String(opts.now ?? "");
  const max = Math.max(0, opts.max ?? INTENT_INJECT_MAX_LINES);
  if (max === 0) return [];
  const scored: Array<{ row: SoulGoalRow; strength: number; ms: number; line: string }> = [];
  for (const row of rows ?? []) {
    if (!row || row.kind !== "desire" || row.status !== "active") continue;
    if (String(row.title ?? "") === "") continue;
    const at = String(row.updated_at ?? row.valid_from ?? "");
    if (intentExpired(at, now)) continue;
    const strength = intentStrength(at, now);
    if (!(strength >= INTENT_INJECT_MIN_STRENGTH)) continue;
    const stamp = intentStamp(at);
    if (stamp === "") continue;
    const line = intentLineOf(row, stamp);
    if (line.length > INTENT_LINE_MAX_CHARS) continue;
    const ms = toMs(at);
    scored.push({ row, strength, ms: Number.isFinite(ms) ? ms : 0, line });
  }
  scored.sort((a, b) => b.strength - a.strength || b.ms - a.ms || a.row.goal_id.localeCompare(b.row.goal_id));
  return scored.slice(0, max);
}

/** 挑出要注入的行（纯函数）：给成节渲染用，最多两条。 */
export function pickIntentLines(rows: readonly SoulGoalRow[], opts: { now: string; max?: number }): string[] {
  return scoredIntentRows(rows, opts).map((s) => s.line);
}

/**
 * 每轮尾巴的单行（与节渲染同一批门禁，只取最强那条）。
 *
 * 形态「在往哪儿使劲：<逐字 title>（MM-DD 你说过）」——与前缀「近期心境：」「未完的事：」同一风格；
 * 没有通过门禁的方向返回空串，调用方整行不写。
 */
export function intentTurnLine(rows: readonly SoulGoalRow[], opts: { now: string }): string {
  const top = scoredIntentRows(rows, { now: opts.now, max: 1 })[0];
  if (!top) return "";
  const line = "在往哪儿使劲：" + String(top.row.title ?? "") + "（" + intentStamp(String(top.row.updated_at ?? top.row.valid_from ?? "")) + " 你说过）";
  return line.length > INTENT_LINE_MAX_CHARS + 8 ? "" : line;
}

/**
 * 注入节渲染：有行才出标题，行总长超 160 字从尾部整行丢。
 * 没有行返回空串——调用方直接不写这一节（不占位、不写「暂无」）。
 */
export function renderIntentSection(lines: readonly string[]): string {
  const kept: string[] = [];
  let used = INTENT_SECTION_TITLE.length;
  for (const line of lines ?? []) {
    if (typeof line !== "string" || line === "") continue;
    const add = line.length + 1;
    if (used + add > INTENT_SECTION_MAX_CHARS) break;
    kept.push(line);
    used += add;
  }
  if (kept.length === 0) return "";
  return INTENT_SECTION_TITLE + "\n" + kept.join("\n");
}
