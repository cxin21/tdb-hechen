/**
 * 巩固通道（ADR-0039）：把某一周的自传章节回头重写一版。
 *
 * 与周重算的分工：周重算（narrative.ts）是按 episode 派生一版，同一批证据每天算出同一段文字；
 * 这一条是「过一阵回头看，那段到底是怎么回事」——它不该产出同一句话的复述。
 *
 * 本模块只做四件事：造幂等键（不含 now）、五道门、提示词与受检解析、暴露给调用方的纯函数。
 * 落库与调度由 store 端口和 worker 负责，这里不碰数据库。
 */
import { createHash } from "node:crypto";
import type { SoulNarrativeRow } from "../store/soul-event-types.js";
import { NARRATIVE_CONCLUSION_WORDS } from "./narrative.js";
import type { SoulEpisode } from "./types.js";

/** 少于两条真证据的「重述」只是复述（C2）。 */
export const CONSOLIDATE_MIN_EVIDENCE = 2;
/** 同一章 30 天内只重述一次：回头看太勤，写出来的是同一句话换措辞。 */
export const CONSOLIDATE_COOLDOWN_DAYS = 30;
export const CONSOLIDATE_MAX_EPISODES = 24;
export const CONSOLIDATE_EPISODE_CHARS = 240;
export const CONSOLIDATE_REWRITE_MIN_CHARS = 40;
export const CONSOLIDATE_REWRITE_MAX_CHARS = 600;
export const CONSOLIDATE_MAX_PROPOSALS = 4;
export const CONSOLIDATE_PROPOSAL_MAX_CHARS = 80;
export const CONSOLIDATE_MAX_TOKENS = 16384;
export const CONSOLIDATE_TIMEOUT_MS = 60_000;
export const CONSOLIDATE_TASK_ID = "soul-consolidate";

export type ConsolidateGateCode = "ok" | "no_target" | "struct" | "evidence_missing" | "cooldown";

export interface ConsolidateProposal {
  kind: "preference" | "boundary";
  statement: string;
  evidenceEpisodeIds: string[];
}

export interface ConsolidateResult {
  /** 重写后的标题（<=24 字，不许带结论词）。 */
  title: string;
  /** 重写后的摘要（40-600 字，不许带结论词）。 */
  summary: string;
  /** 0-3 条：她当时付出的代价或放弃的东西。 */
  lessons: string[];
  /** 0-4 条自我模型候选，每条都要挂 >=2 条真证据。 */
  proposals: ConsolidateProposal[];
}

function sha1(text: string): string {
  return createHash("sha1").update(text).digest("hex");
}

function clip(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max).join("");
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function msOf(value: unknown): number {
  const raw = String(value ?? "");
  if (raw === "") return Number.NaN;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : Number.NaN;
}

/**
 * 证据 hash：与顺序无关（同一批证据换个顺序不该算新一批）。
 * 章引用带上 version 与 hash：目标章自己变了，说明「要重述的那版」已经不是原来那版。
 */
export function consolidateEvidenceHash(
  episodeIds: readonly string[],
  chapterRefs: ReadonlyArray<{ chapterId: string; version: number; hash: string }> = [],
): string {
  const eps = Array.from(new Set((episodeIds ?? []).map((id) => String(id ?? "")).filter((id) => id !== ""))).sort();
  const chapters = (chapterRefs ?? []).map((c) => String(c.chapterId) + "#" + String(c.version) + "#" + String(c.hash)).sort();
  return sha1(eps.join("|") + "||" + chapters.join("|")).slice(0, 16);
}

/** 幂等键：consol:<租户戳>:<起点 YYYY-MM-DD>:<终点>:<证据 hash>（不含 now）。 */
export function consolidateKeyOf(input: {
  tenantTag: string;
  windowStart: string;
  windowEnd: string;
  evidenceHash: string;
}): string {
  return [
    "consol",
    String(input.tenantTag ?? ""),
    clip(String(input.windowStart ?? ""), 10),
    clip(String(input.windowEnd ?? ""), 10),
    String(input.evidenceHash ?? ""),
  ].join(":");
}

/**
 * 五道门。顺序就是代价顺序：先摘掉没有目标/结构不对的，再看证据条数与真实性，最后查冷却。
 */
export function gateConsolidation(input: {
  target: SoulNarrativeRow | null | undefined;
  evidenceIds: readonly string[];
  /** 库里真存在的那些 id（用 readSoulEpisodeIdsByIds 精确查，不用窗口集合）。 */
  verifiedIds?: ReadonlySet<string>;
  /** 这一章上一次被重述的时刻（ISO）。 */
  lastRunAt?: string | null;
  now: string;
  cooldownDays?: number;
}): { ok: boolean; code: ConsolidateGateCode } {
  const target = input.target;
  if (!target) return { ok: false, code: "no_target" };
  if (textOf(target.chapter_id) === "") return { ok: false, code: "struct" };
  if (!Number.isFinite(msOf(target.period_start)) || !Number.isFinite(msOf(target.period_end))) {
    return { ok: false, code: "struct" };
  }
  if (String(target.status ?? "") !== "active") return { ok: false, code: "struct" };
  // 已经重述过的章不再重述：套娃会让「当时有效的说法」变成一条查不到头的链。
  if (String(target.revision_kind ?? "weekly") !== "weekly") return { ok: false, code: "struct" };
  const ids = Array.from(new Set((input.evidenceIds ?? []).filter((id) => typeof id === "string" && id !== "")));
  if (ids.length < CONSOLIDATE_MIN_EVIDENCE) return { ok: false, code: "evidence_missing" };
  const verified = input.verifiedIds;
  if (verified !== undefined && ids.some((id) => !verified.has(id))) {
    return { ok: false, code: "evidence_missing" };
  }
  const lastMs = msOf(input.lastRunAt ?? "");
  const nowMs = msOf(input.now);
  const cooldownDays = Number.isFinite(input.cooldownDays) ? Number(input.cooldownDays) : CONSOLIDATE_COOLDOWN_DAYS;
  if (Number.isFinite(lastMs) && Number.isFinite(nowMs) && nowMs - lastMs < cooldownDays * 86_400_000) {
    return { ok: false, code: "cooldown" };
  }
  return { ok: true, code: "ok" };
}

export interface ConsolidateContext {
  /** 要被重写的那一周（title 与 summary 是「当时的说法」，供模型对照）。 */
  target: { chapterId: string; periodStart: string; periodEnd: string; title: string; summary: string };
  /** 那周的证据 + 之后的补充证据（按时间升序）。 */
  episodes: ReadonlyArray<SoulEpisode>;
  now: string;
}

export const CONSOLIDATE_SYSTEM_PROMPT = [
  "你在帮一个人回看她自己走过的一段日子。你只能使用给你的对话原文，不许补充没出现在里面的细节。",
  "输出必须是 JSON 对象，字段：title（<=24 字的中文短语）、summary（120-260 字，按时间顺序说清那段发生了什么、她当时怎么选的）、lessons（0-3 条，每条 <=60 字，只写她当时付出的代价或放弃的东西）、proposals（0-4 条，每条 {kind, statement, evidenceEpisodeIds}）。",
  "title 与 summary 里都不许出现这些结论词：" + NARRATIVE_CONCLUSION_WORDS.join("、") + "。",
  "proposals.kind 只能是 preference 或 boundary；statement 用「我」开头，写她自己承认的偏好或边界，不是建议别人怎么做。",
  "evidenceEpisodeIds 只能填给你的 ep-* id，至少 2 个；证据不够就整条不要写。",
  "只输出 JSON，不要解释、不要代码块。",
].join("\n");

function episodeLine(episode: SoulEpisode): string {
  const head = "- " + String(episode.at ?? "") + " · " + String(episode.kind ?? "") + " · " + textOf(episode.episodeId) + "：" + textOf(episode.title);
  const lines = [head];
  const quote = clip(textOf(episode.userStance), CONSOLIDATE_EPISODE_CHARS);
  if (quote !== "") lines.push("  他说：" + quote);
  const reply = clip(textOf(episode.agentStanceFull ?? episode.agentStance), CONSOLIDATE_EPISODE_CHARS);
  if (reply !== "") lines.push("  我说：" + reply);
  return lines.join("\n");
}

export function buildConsolidatePrompt(ctx: ConsolidateContext): string {
  const target = ctx.target;
  const episodes = (ctx.episodes ?? []).slice(0, CONSOLIDATE_MAX_EPISODES);
  const head = [
    "要回看的那一周：" + clip(target.periodStart, 10) + " ~ " + clip(target.periodEnd, 10),
    "当时的写法：" + target.title + "｜" + target.summary,
    "",
    "证据（" + episodes.length + " 条，按时间升序）：",
  ].join("\n");
  return head + "\n" + episodes.map(episodeLine).join("\n");
}

function hasConclusionWord(text: string): boolean {
  return NARRATIVE_CONCLUSION_WORDS.some((word) => text.includes(word));
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const text = String(raw ?? "").trim();
  if (text === "") return null;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * 解析模型输出。任何一条不合格就整体拒（返回 null）：重述章写进去会顶掉周章，
 * 宁可这轮不重述，也不留一条带假证据或结论词的自我史。
 */
export function parseConsolidateOutput(raw: string, validIds: ReadonlySet<string>): ConsolidateResult | null {
  const obj = parseJsonObject(raw);
  if (!obj) return null;
  const title = textOf(obj.title);
  if (title === "" || Array.from(title).length > 24 || hasConclusionWord(title)) return null;
  const summary = textOf(obj.summary);
  const summaryChars = Array.from(summary).length;
  if (summaryChars < CONSOLIDATE_REWRITE_MIN_CHARS || summaryChars > CONSOLIDATE_REWRITE_MAX_CHARS) return null;
  if (hasConclusionWord(summary)) return null;
  const lessons = (Array.isArray(obj.lessons) ? obj.lessons : [])
    .map((item) => textOf(item))
    .filter((item) => item !== "" && Array.from(item).length <= 60 && !hasConclusionWord(item))
    .slice(0, 3);
  const proposals: ConsolidateProposal[] = [];
  for (const item of Array.isArray(obj.proposals) ? obj.proposals : []) {
    if (item === null || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const kind = textOf(row.kind);
    if (kind !== "preference" && kind !== "boundary") continue;
    const statement = textOf(row.statement);
    if (statement === "") continue;
    if (Array.from(statement).length > CONSOLIDATE_PROPOSAL_MAX_CHARS) continue;
    if (hasConclusionWord(statement)) continue;
    const ids = Array.from(new Set(
      (Array.isArray(row.evidenceEpisodeIds) ? row.evidenceEpisodeIds : [])
        .map((id) => textOf(id))
        .filter((id) => id !== "" && validIds.has(id)),
    ));
    if (ids.length < CONSOLIDATE_MIN_EVIDENCE) continue;
    proposals.push({ kind, statement, evidenceEpisodeIds: ids });
    if (proposals.length >= CONSOLIDATE_MAX_PROPOSALS) break;
  }
  return { title, summary, lessons, proposals };
}

export interface ConsolidateRunnerLike {
  run(params: {
    prompt: string;
    systemPrompt?: string;
    taskId: string;
    timeoutMs?: number;
    maxTokens?: number;
  }): Promise<string>;
}

/** 把 runner 包成巩固通道：模型炸了或输出不合格都返回 null（本轮不重述），不抛。 */
export function createConsolidator(
  runner: ConsolidateRunnerLike,
  opts?: { taskId?: string; timeoutMs?: number; maxTokens?: number; logger?: { warn?: (msg: string) => void } },
): (ctx: ConsolidateContext) => Promise<ConsolidateResult | null> {
  const taskId = opts?.taskId ?? CONSOLIDATE_TASK_ID;
  return async (ctx) => {
    const validIds = new Set((ctx.episodes ?? []).map((ep) => textOf(ep.episodeId)).filter((id) => id !== ""));
    if (validIds.size < CONSOLIDATE_MIN_EVIDENCE) return null;
    let raw: string;
    try {
      raw = await runner.run({
        prompt: buildConsolidatePrompt(ctx),
        systemPrompt: CONSOLIDATE_SYSTEM_PROMPT,
        taskId,
        timeoutMs: opts?.timeoutMs ?? CONSOLIDATE_TIMEOUT_MS,
        maxTokens: opts?.maxTokens ?? CONSOLIDATE_MAX_TOKENS,
      });
    } catch (err) {
      opts?.logger?.warn?.("[soul-consolidate] 模型调用失败：" + (err instanceof Error ? err.message : String(err)));
      return null;
    }
    return parseConsolidateOutput(raw, validIds);
  };
}