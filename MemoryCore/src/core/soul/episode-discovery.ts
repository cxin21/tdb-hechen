/**
 * W2（B4）事件发现的 LLM 侧：把「这一句是不是值得记的行为证据、属于哪一类」从词表换成一次判读。
 *
 * 病灶（2026-12-07 第一性原理诊断）：mineEpisodes 的事件发现是纯正则——八张词表归 15 类，
 * 命中不了词表的发言整条不进事件池。后果是她的行为证据只剩「下一句回复」那一列：
 * 两小时的排障长谈、一次失败、一个笑话，只要没写「错/不对/算了」就不算事件。
 * 计票侧（trait-judge）早就是 LLM 了，缺的是它上游的候选面。
 *
 * 三条硬约束（决定了这里为什么长这样）：
 * 1) 只增不改删：判读只能「补一条规则漏掉的事件」或「改一条规则判错 kind」，
 *    不能删规则已接受的事件——删了就抽掉刚接好的行为证据注入面（ADR-0033）。
 * 2) 落库字段仍由同一段代码造：这里只吐 recordId → kind/object 的覆盖表，
 *    标题、证据 id、speaker、近似去重、affect 全留在 mineEpisodes 里，两条路共用一份。
 * 3) 增量 + 有界：游标只吃没看过的 user 行，每 tick ≤ 24 轮；游标在「尝试过」后推进
 *    （失败也推进）——规则层还在跑，丢了这一批等于退回今天的行为，而不是把管道卡死。
 *
 * 信息屏障（与 trait-judge 同纪律）：判读侧只看 L0 原话与前后各一条助手回复，
 * 不看人格卡、不看轴值、不看标签，也不看它上一轮判过什么。
 */
import type { Logger } from "../types.js";
import { SOUL_EPISODE_KINDS, type SoulEpisodeKind } from "./types.js";
import type { EpisodeSourceRow } from "./episode.js";
import { KIND_ZH, isUtteranceLike } from "./episode.js";

export const EPISODE_DISCOVERY_TASK_ID = "memory.soul-episode-discovery";
/** 判读要输出「逐条 id + kind + 对象」，与判侧同因：reasoning 会把 content 吃光。 */
export const EPISODE_DISCOVERY_MAX_TOKENS = 32768;
export const EPISODE_DISCOVERY_TIMEOUT_MS = 60_000;
/** 每 tick 最多判几轮：24 轮 ≈ 一次真实对话的一段，够覆盖，又不会把热路预算吃穿。 */
export const EPISODE_DISCOVERY_MAX_TURNS = 24;
/** 与 mineEpisodes 的短句闸同量级：再短的多半是「好的」「收到」，判读也不该把它当证据。 */
export const EPISODE_DISCOVERY_MIN_CHARS = 6;
/** prompt 里原话与回复的截断：判读只需要能看懂「他在说什么、我怎么回」，不要整段日志。 */
export const EPISODE_DISCOVERY_TEXT_CLIP = 600;
export const EPISODE_DISCOVERY_REPLY_CLIP = 240;
/** 覆盖行的来源戳：落进 episode.signals，展示侧据此说明「这条是判读补的」。 */
export const EPISODE_DISCOVERY_SIGNAL = "llm:discovery";

/** 一条待判读的原话（已带上下文）：只含事实，不含我们的分类结果。 */
export interface DiscoveryTurn {
  recordId: string;
  at: string;
  sessionId: string;
  text: string;
  /** 我上一句说了什么（判「他是不是在追这一轮的交付」要用）。 */
  prevAssistant?: string;
  /** 我下一句怎么回（判「他这句话冲不冲我」要用）。 */
  nextAssistant?: string;
}

export interface DiscoveryJudgement {
  recordId: string;
  kind: SoulEpisodeKind;
  /** 可选：「关于什么」。判读抽不出就留空，绝不退回「原文前 24 字」。 */
  object?: string;
}

export interface EpisodeDiscoveryResult {
  /** 判读认为「值得记」的那些轮。空数组是正常结果（这 24 轮都是寒暄）。 */
  judgements: DiscoveryJudgement[];
  /** 原始输出里有、但过不了校验的条数（未知 kind / 未知 id / 重复）。不静默。 */
  invalid: number;
}

export type EpisodeDiscovery = (turns: DiscoveryTurn[]) => Promise<EpisodeDiscoveryResult>;

/** 覆盖表：recordId → 判读结论。交回 mineEpisodes 消费。 */
export interface KindOverride {
  kind: SoulEpisodeKind;
  object?: string;
  signal: string;
}

/** 游标：只处理严格晚于它的行（同刻按 recordId 字典序，保证不重不漏）。 */
export interface DiscoveryCursor {
  at: string;
  recordId: string;
}

export function parseDiscoveryCursor(raw: string | undefined | null): DiscoveryCursor | undefined {
  const text = String(raw ?? "").trim();
  if (text === "") return undefined;
  const cut = text.indexOf("|");
  if (cut <= 0) return undefined;
  const at = text.slice(0, cut).trim();
  const recordId = text.slice(cut + 1).trim();
  if (at === "" || recordId === "" || Number.isNaN(Date.parse(at))) return undefined;
  return { at, recordId };
}

export function formatDiscoveryCursor(turn: Pick<DiscoveryTurn, "at" | "recordId">): string {
  return `${turn.at}|${turn.recordId}`;
}

function clip(text: string, max: number): string {
  const flat = String(text ?? "").replace(/\s+/gu, " ").trim();
  return Array.from(flat).slice(0, max).join("");
}

/**
 * 行时刻 → 规范 ISO。与 episode.ts 的 toIso 逐字同口径（recorded_at 优先，timestamp 兜底且
 * 兼容秒/毫秒）——游标是按这个字符串比对的，两边口径一旦分叉，同一行会被判成「没判过」而重判。
 */
function rowAt(row: EpisodeSourceRow): string | undefined {
  if (typeof row.recorded_at === "string" && row.recorded_at.length > 0) {
    const t = Date.parse(row.recorded_at);
    if (Number.isFinite(t)) return new Date(t).toISOString();
  }
  if (typeof row.timestamp === "number" && Number.isFinite(row.timestamp)) {
    const ms = row.timestamp > 1e12 ? row.timestamp : row.timestamp * 1000;
    return new Date(ms).toISOString();
  }
  return undefined;
}

/**
 * 从 L0 行里挑出「还没判过、值得送判」的那批轮次：只取用户原话，剔掉注入体与寒暄，
 * 带上同会话里前后各一条助手回复，取最新的 maxTurns 条（按时间正序返回）。
 *
 * 为什么取最新而不是最旧：游标保证不重复，而最新的一批才是「她此刻的样子」的证据；
 * 旧行积压时宁可少判几条旧的，也不让判读永远追不上今天的对话。
 */
export function collectDiscoveryTurns(
  rows: EpisodeSourceRow[],
  opts?: { after?: DiscoveryCursor; maxTurns?: number; minChars?: number },
): DiscoveryTurn[] {
  const maxTurns = Math.max(1, Math.floor(opts?.maxTurns ?? EPISODE_DISCOVERY_MAX_TURNS));
  const minChars = Math.max(1, Math.floor(opts?.minChars ?? EPISODE_DISCOVERY_MIN_CHARS));
  const after = opts?.after;
  const afterMs = after ? Date.parse(after.at) : Number.NaN;
  const afterId = after ? after.recordId : "";

  const bySession = new Map<string, EpisodeSourceRow[]>();
  for (const row of rows ?? []) {
    if (!row) continue;
    if (typeof row.message_text !== "string" || row.message_text.trim() === "") continue;
    // 分组时**必须收全部角色**：我上一句/下一句是同会话里的 assistant 行，
    // 若在这里就只留 user，前后文永远是空的（2026-12-07 单测抓到的真缺陷——
    // 判「他这句话冲不冲我的交付」全靠这两行，丢了等于判读在盲读）。
    const key = String(row.session_id ?? "");
    const list = bySession.get(key);
    if (list) list.push(row);
    else bySession.set(key, [row]);
  }

  const out: DiscoveryTurn[] = [];
  for (const [sessionId, list] of bySession) {
    const ordered = [...list].sort((a, b) => {
      const av = Date.parse(rowAt(a) ?? "") || 0;
      const bv = Date.parse(rowAt(b) ?? "") || 0;
      return av - bv || String(a.record_id).localeCompare(String(b.record_id));
    });
    for (let i = 0; i < ordered.length; i += 1) {
      const row = ordered[i];
      // 候选只取用户原话：assistant 行在上面的分组里保留只是为了给候选当上下文。
      if (String(row.role) !== "user") continue;
      const at = rowAt(row);
      if (!at) continue;
      const recordId = String(row.record_id ?? "");
      if (recordId === "") continue;
      // 游标之后的才算「没判过」；同刻用 recordId 比序，避免同毫秒的两行互相挡住。
      if (after) {
        const ms = Date.parse(at);
        if (Number.isFinite(afterMs)) {
          if (ms < afterMs) continue;
          if (ms === afterMs && recordId <= afterId) continue;
        } else if (recordId <= afterId) continue;
      }
      const flat = String(row.message_text).replace(/\s+/gu, " ").trim();
      // 注入体是系统提示词外壳，不是他的话；放进来会把「不对/重做」判成他的情绪。
      if (!isUtteranceLike(flat)) continue;
      if (Array.from(flat).length < minChars) continue;
      let prevAssistant = "";
      for (let j = i - 1; j >= 0; j -= 1) {
        if (String(ordered[j].role) !== "assistant") continue;
        prevAssistant = clip(String(ordered[j].message_text ?? ""), EPISODE_DISCOVERY_REPLY_CLIP);
        break;
      }
      let nextAssistant = "";
      for (let j = i + 1; j < ordered.length; j += 1) {
        if (String(ordered[j].role) !== "assistant") continue;
        nextAssistant = clip(String(ordered[j].message_text ?? ""), EPISODE_DISCOVERY_REPLY_CLIP);
        break;
      }
      out.push({
        recordId,
        at,
        sessionId,
        text: clip(flat, EPISODE_DISCOVERY_TEXT_CLIP),
        ...(prevAssistant !== "" ? { prevAssistant } : {}),
        ...(nextAssistant !== "" ? { nextAssistant } : {}),
      });
    }
  }
  out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.recordId.localeCompare(b.recordId));
  return out.length > maxTurns ? out.slice(out.length - maxTurns) : out;
}

const KIND_MENU = SOUL_EPISODE_KINDS.map((k) => `${k}（${KIND_ZH[k]}）`).join("、");

export const EPISODE_DISCOVERY_SYSTEM_PROMPT = [
  "你是人格维护里的事件发现器。给你的是真实对话里他连着的若干句原话，每句带 id、时刻、",
  "我上一句说了什么、我下一句怎么回。你只做一件事：判断哪几句是关于他自己、或关于我们之间的",
  "行为证据，并给它归类。",
  "",
  "判断口径：",
  "- 行为证据 = 他表明了偏好/取舍/边界/标准，或对我这一轮的做法给了判断（肯定、纠正、追责、",
  "  催促、作罢），或暴露了此刻的情绪与心情，或在定约定、拍板、提要求。",
  "- 不是证据：寒暄与确认（好的、收到、嗯、可以）、纯信息粘贴（日志、代码、长文档）、",
  "  单纯派活且没有任何态度（那是任务，不是他这个人）。",
  "- 长谈里往往只有一两句是证据，其余是过程。宁可漏，不要为了凑数把过程句算成证据。",
  "- 打趣、日常、心情也算证据：一个人怎么开玩笑、日常在忙什么，同样说明他是谁。",
  "- 只看文本本身，不要猜他是谁，也不要引用任何标签或结论。",
  "",
  "可选类别（kind 必须取下面之一）：",
  "  " + KIND_MENU,
  "",
  "输出：只输出一个 JSON 对象，形如",
  "{\"events\":[{\"id\":\"<该句的 id>\",\"kind\":\"correction\",\"object\":\"<关于什么，可省略>\"}]}",
  "没有任何证据时输出 {\"events\":[]}。",
  "硬规则：id 必须照抄给你的 id；不许编造 id；不许复述原话；object 不超过 24 字，抽不出就不写。",
].join("\n");

export function buildEpisodeDiscoveryPrompt(turns: DiscoveryTurn[]): string {
  const blocks = turns.map((t, i) => {
    const lines = [`[${i + 1}] id=${t.recordId} at=${t.at}`];
    if (t.prevAssistant) lines.push(`  我上一句：${t.prevAssistant}`);
    if (t.nextAssistant) lines.push(`  我下一句：${t.nextAssistant}`);
    lines.push(`  他说：${t.text}`);
    return lines.join("\n");
  });
  return [`共 ${turns.length} 句，按时间顺序：`, "", ...blocks, "", "只输出 JSON。"].join("\n");
}

const KIND_SET = new Set<string>(SOUL_EPISODE_KINDS);

/** 去掉围栏与前后闲话，取出第一个 { 到最后一个 }。 */
function extractJson(raw: string): string {
  const text = String(raw ?? "").replace(/^\s*```(?:json)?/iu, "").replace(/```\s*$/u, "").trim();
  // 顶层既可能是 {events:[...]} 也可能是裸数组（模型两种都给过）：取最靠前的那个开括号，
  // 再配同类闭括号。只找 { 会把裸数组当成空输出，判读等于白跑一次。
  const objStart = text.indexOf("{");
  const arrStart = text.indexOf("[");
  if (objStart < 0 && arrStart < 0) return "";
  if (objStart >= 0 && (arrStart < 0 || objStart < arrStart)) {
    const end = text.lastIndexOf("}");
    return end > objStart ? text.slice(objStart, end + 1) : "";
  }
  const end = text.lastIndexOf("]");
  return end > arrStart ? text.slice(arrStart, end + 1) : "";
}

/**
 * 解析判读输出。承诺不抛：畸形 JSON 记一条 invalid 后返回空结果，
 * 未知 kind / 未知 id / 重复 id 各记一条 invalid——「说胡话」必须与「没意见」可区分。
 */
export function parseEpisodeDiscoveryOutput(
  raw: string,
  validIds: ReadonlySet<string>,
): EpisodeDiscoveryResult {
  const json = extractJson(raw);
  if (json === "") return { judgements: [], invalid: 1 };
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { judgements: [], invalid: 1 };
  }
  const events = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { events?: unknown })?.events)
      ? (parsed as { events: unknown[] }).events
      : null;
  if (events === null) return { judgements: [], invalid: 1 };
  const judgements: DiscoveryJudgement[] = [];
  const seen = new Set<string>();
  let invalid = 0;
  for (const item of events) {
    if (!item || typeof item !== "object") { invalid += 1; continue; }
    const rec = item as Record<string, unknown>;
    const id = String(rec.id ?? rec.recordId ?? rec.record_id ?? "").trim();
    const kind = String(rec.kind ?? "").trim().toLowerCase();
    if (id === "" || !KIND_SET.has(kind)) { invalid += 1; continue; }
    if (validIds.size > 0 && !validIds.has(id)) { invalid += 1; continue; }
    if (seen.has(id)) { invalid += 1; continue; }
    seen.add(id);
    const objectRaw = typeof rec.object === "string" ? rec.object.replace(/\s+/gu, " ").trim() : "";
    judgements.push({
      recordId: id,
      kind: kind as SoulEpisodeKind,
      ...(objectRaw !== "" ? { object: Array.from(objectRaw).slice(0, 48).join("") } : {}),
    });
  }
  return { judgements, invalid };
}

/**
 * 把 runner 包成 worker 的 episodeDiscovery：与 createTraitJudge 同风格——
 * 解析失败=零判断不抛（判读说胡话不该把整轮人格维护带崩），只对「推理吃光 token」重试一次。
 */
export function createEpisodeDiscovery(
  runner: {
    run(params: {
      prompt: string;
      systemPrompt?: string;
      taskId: string;
      timeoutMs?: number;
      maxTokens?: number;
    }): Promise<string>;
  },
  opts?: { taskId?: string; timeoutMs?: number; maxTokens?: number; logger?: Logger },
): EpisodeDiscovery {
  const taskId = opts?.taskId ?? EPISODE_DISCOVERY_TASK_ID;
  return async (turns) => {
    const list = Array.isArray(turns) ? turns : [];
    if (list.length === 0) return { judgements: [], invalid: 0 };
    const validIds = new Set(list.map((t) => t.recordId));
    const call = () =>
      runner.run({
        prompt: buildEpisodeDiscoveryPrompt(list),
        systemPrompt: EPISODE_DISCOVERY_SYSTEM_PROMPT,
        taskId,
        timeoutMs: opts?.timeoutMs ?? EPISODE_DISCOVERY_TIMEOUT_MS,
        maxTokens: opts?.maxTokens ?? EPISODE_DISCOVERY_MAX_TOKENS,
      });
    let raw: string;
    try {
      raw = await call();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/empty response|finishReason=length/i.test(msg)) throw err;
      opts?.logger?.warn?.(`[soul-episode-discovery] empty response, retry once: ${msg}`);
      raw = await call();
    }
    try {
      return parseEpisodeDiscoveryOutput(raw, validIds);
    } catch {
      return { judgements: [], invalid: 1 };
    }
  };
}

/** 判读结论 → mineEpisodes 的覆盖表。signal 统一打来源戳，展示侧据此区分「判读补的」。 */
export function toKindOverrides(result: EpisodeDiscoveryResult): Map<string, KindOverride> {
  const out = new Map<string, KindOverride>();
  for (const j of result.judgements ?? []) {
    if (out.has(j.recordId)) continue;
    out.set(j.recordId, {
      kind: j.kind,
      ...(j.object ? { object: j.object } : {}),
      signal: EPISODE_DISCOVERY_SIGNAL,
    });
  }
  return out;
}
