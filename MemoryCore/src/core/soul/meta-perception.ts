/**
 * 对方模型（soul_person_state.model_json）的可数事实层（ADR-0040）。
 *
 * 为什么只写可数事实、不写命题：
 *  - 用户 m01467：注入面只给数据与时点，不给结论与指令。模型手里已经有对方原话，
 *    低分辨率的结论（「他要的是先给结论」）只会覆盖它自己的判断。
 *  - 所以这里只统计「多少次 / 最近哪一刻 / 原话是什么」；档位词、评分、猜测一律
 *    不写进 model_json.rows（要留也只留在日志与 suppressed 里）。
 *
 * 三组事实（每行都必须同时带 数字 / 时刻 / 逐字引文，缺一不渲染）：
 *  - expects_role：窗口内他最常出现的「关于什么」（episode.object，由挖矿侧确定性抽取，
 *    不是这里新造的语义分类），分母是可归类条数；
 *  - investment：窗口内他出现的次数与最近一次的时刻（praise 也算——它同样证明「他来了」；
 *    但 praise 不计入 tolerance，那不是「他对改错的反应」）；
 *  - tolerance：纠正/抱怨类事件里，他的原话带不带「认下」措辞（接受 vs 顶回来）。
 *
 * 刻意不做衰减：窗口内计数就是事实，4 次不能变成 2.3 次。META_HALF_LIFE_DAYS
 * 只用于**独立性判定**（见 metaEvidenceIndependent），不参与任何计数。
 *
 * 窗口 42 天：与 PERSON_STATE_HALF_LIFE_DAYS=120 不同口径——那边是态度回淡，
 * 这里是「最近一个多月他怎么和我说话」；再长会把上个月的事讲成现在的他。
 *
 * 常量写死在代码里（与 person-state 同一惯例：不新增配置项/开关/环境变量）。
 */
import type { SoulEpisode, SoulEpisodeKind } from "./types.js";

/** 统计窗口（天）。 */
export const META_WINDOW_DAYS = 42;

/**
 * 独立性判定的半衰期（天）。只回答「两次提及算不算两次独立观察」，不缩放任何计数。
 * 2^(-span/21) <= 0.5 等价于 span >= 21：相隔一个半衰期以上的两次提及一定独立；
 * 同一半衰期内密集出现更像「一口气说了一串」，此时要求 3 个不同自然日才算独立。
 */
export const META_HALF_LIFE_DAYS = 21;

/** 判为独立观察至少要覆盖的不同自然日数。 */
export const META_MIN_INDEPENDENT_DAYS = 2;

/** 注入面最多几行（稳定段的「关于对面」末块）。 */
export const META_MAX_ROWS = 3;

/** 注入面这几行的总字数上限（稳定段总预算 2400 字里的一块）。 */
export const META_MAX_CHARS = 220;

/** 一行引文的上限：超长原话只截前缀并用「…」标出，仍是他自己说的话。 */
export const META_QUOTE_MAX_CHARS = 36;

/** 纠正/否定类事件：只有这两类意味着「他冲着我的产出说话」。 */
export const META_NEGATION_KINDS: readonly SoulEpisodeKind[] = ["correction", "complaint"];

/**
 * 他「认下」的措辞（只认字面）。这里只做**计数分组**，命中的字面片段才是渲染出的标签，
 * 所以注入面永远印他自己的词，不印「接受/抵触」这类我的归类词。
 */
const META_ACCEPT_PATTERNS: readonly RegExp[] = [
  /是我搞错|我搞错/u,
  /我错了/u,
  /是我的问题/u,
  /是我弄错|我弄错/u,
  /我记错/u,
  /我理解错/u,
  /按你说的/u,
];

/** 他把判断权交给我 / 已经不打算再较真：这两种在场时，「他的反应」不再可读。 */
const META_TRUSTED = /你自己(?:找|选)最优|交给你定|你自己决定/u;

const DAY_MS = 86_400_000;

export type MetaPerceptionKind = "expects_role" | "investment" | "tolerance";

/**
 * 一行可数事实。
 *
 * 三要素是硬要求：count/total（数字）+ at（时刻）+ quote（逐字引文）。
 * 少任何一项，renderMetaPerceptionLines 都不会渲染它——宁可不写，也不写半句。
 */
export interface MetaPerceptionRow {
  kind: MetaPerceptionKind;
  /** 逐字片段：expects_role = episode.object；tolerance = 他原话里命中的认下措辞；investment = 空。 */
  label: string;
  /** 这一组在窗口内的次数（整数，不衰减）。 */
  count: number;
  /** 分母：expects_role = 可归类条数；tolerance = 否定类条数；investment = 出场次数。 */
  total: number;
  /** 最近一次的 ISO 时刻。 */
  at: string;
  /** 他的逐字原话（episode.quote.text，非 assistant 侧）。 */
  quote: string;
}

/** soul_person_state.model_json 的形状（零 DDL：整份塞进既有 JSON 列）。 */
export interface MetaPerceptionModel {
  /** 窗口起点（ISO）。 */
  windowStart: string;
  /** 窗口终点 = 这一次重算的 now。 */
  windowEnd: string;
  /** 重算结果，不是追加。 */
  rows: MetaPerceptionRow[];
  updatedAt: string;
  /** 被软抑制、因此没出行的组（只审计，不进注入面）。 */
  suppressed?: string[];
}

function oneLineText(s: unknown): string {
  if (typeof s !== "string") return "";
  return s.replace(/\s+/gu, " ").trim();
}

/** 他的逐字引文：只认 user 侧，assistant 侧的话不是「他说过什么」。 */
function quoteOf(ep: SoulEpisode): string {
  const q = ep.quote;
  if (!q || typeof q.text !== "string") return "";
  if (typeof q.role === "string" && q.role !== "" && q.role !== "user") return "";
  const text = oneLineText(q.text);
  if (text === "") return "";
  return text.length <= META_QUOTE_MAX_CHARS ? text : text.slice(0, META_QUOTE_MAX_CHARS) + "…";
}

function acceptLabel(stance: string): string {
  const text = oneLineText(stance);
  if (text === "") return "";
  for (const re of META_ACCEPT_PATTERNS) {
    const m = re.exec(text);
    if (m && m[0] !== "") return m[0];
  }
  return "";
}

/** 两个 YYYY-MM-DD 之间的天数差（不可解析返回 NaN）。 */
export function metaDaySpan(a: string, b: string): number {
  const x = Date.parse(a + "T00:00:00.000Z");
  const y = Date.parse(b + "T00:00:00.000Z");
  if (!Number.isFinite(x) || !Number.isFinite(y)) return Number.NaN;
  return Math.abs(y - x) / DAY_MS;
}

/**
 * 独立性判定（**只做闸门，不碰计数**）：
 *  - 至少要覆盖 META_MIN_INDEPENDENT_DAYS 个不同自然日；
 *  - 首末相隔不到半天数（同一天里连说）不算独立观察；
 *  - 首末相隔 < META_HALF_LIFE_DAYS 时（同一簇），要求 3 个不同自然日——半衰期内
 *    反复提同一件事常常是一口气说了一串，1-2 天里两次不足以叫「反复」。
 *
 * 窗口内计数不做任何衰减，见文件头注释。
 */
export function metaEvidenceIndependent(ats: readonly string[]): boolean {
  const days = Array.from(
    new Set(ats.map((at) => (typeof at === "string" ? at.slice(0, 10) : "")).filter((d) => /^\d{4}-\d{2}-\d{2}$/u.test(d))),
  ).sort();
  if (days.length < META_MIN_INDEPENDENT_DAYS) return false;
  const span = metaDaySpan(days[0]!, days[days.length - 1]!);
  if (!Number.isFinite(span) || span < META_MIN_INDEPENDENT_DAYS) return false;
  if (span < META_HALF_LIFE_DAYS) return days.length >= 3;
  return true;
}

/**
 * 重算对方模型（纯函数：同一份 episodes + 同一个 now → 逐字节相同的 JSON）。
 * rows 永远是重算结果，不是在上一次上追加。
 */
export function deriveMetaPerception(args: {
  personKey: string;
  episodes: readonly SoulEpisode[];
  now: string;
  windowDays?: number;
}): MetaPerceptionModel {
  const nowMs = Date.parse(args.now);
  const windowDays = args.windowDays ?? META_WINDOW_DAYS;
  const windowStart = Number.isFinite(nowMs) ? new Date(nowMs - windowDays * DAY_MS).toISOString() : "";

  const mine = args.episodes.filter((ep) => {
    if (!Array.isArray(ep.persons) || ep.persons.length !== 1 || ep.persons[0] !== args.personKey) return false;
    if (typeof ep.archivedAt === "string" && ep.archivedAt.trim() !== "") return false;
    const t = Date.parse(ep.at);
    if (!Number.isFinite(t)) return false;
    // 时钟不可解析时不按窗口丢证据（与 personStateAgeDays 同向：宁可算热）。
    if (!Number.isFinite(nowMs)) return true;
    if (t > nowMs) return false;
    return windowStart === "" ? true : t >= Date.parse(windowStart);
  });

  const model: MetaPerceptionModel = { windowStart, windowEnd: args.now, rows: [], updatedAt: args.now };
  // 覆盖日不足 → 整块空（调用方据此不占位、不写「还不了解他」这类句子）。
  if (!metaEvidenceIndependent(mine.map((ep) => ep.at))) return model;

  const rows: MetaPerceptionRow[] = [];

  // ① 他反复出现的场景：只统计「可归类（object 非空）且有逐字引文」的条目。
  const classifiable = mine.filter((ep) => oneLineText(ep.object) !== "" && quoteOf(ep) !== "");
  if (classifiable.length > 0) {
    const groups = new Map<string, SoulEpisode[]>();
    for (const ep of classifiable) {
      const label = oneLineText(ep.object);
      const list = groups.get(label);
      if (list) list.push(ep);
      else groups.set(label, [ep]);
    }
    let bestLabel = "";
    let bestEps: SoulEpisode[] = [];
    for (const [label, eps] of groups) {
      const latest = (list: SoulEpisode[]): string => list.reduce((acc, ep) => (ep.at > acc ? ep.at : acc), "");
      if (
        bestLabel === "" ||
        eps.length > bestEps.length ||
        (eps.length === bestEps.length && latest(eps) > latest(bestEps))
      ) {
        bestLabel = label;
        bestEps = eps;
      }
    }
    const latestEp = bestEps.reduce((acc, ep) => (ep.at > acc.at ? ep : acc), bestEps[0]!);
    rows.push({
      kind: "expects_role",
      label: bestLabel,
      count: bestEps.length,
      total: classifiable.length,
      at: latestEp.at,
      quote: quoteOf(latestEp),
    });
  }

  // ② 他来的节奏：窗口内出场次数 + 最近一次带引文的时刻。
  const latestQuoted = mine
    .filter((ep) => quoteOf(ep) !== "")
    .reduce<SoulEpisode | null>((acc, ep) => (acc === null || ep.at > acc.at ? ep : acc), null);
  if (latestQuoted) {
    rows.push({
      kind: "investment",
      label: "",
      count: mine.length,
      total: mine.length,
      at: latestQuoted.at,
      quote: quoteOf(latestQuoted),
    });
  }

  // ③ 他对纠正的反应：分母是纠正/否定类条数（praise 不在此列），分子带「认下」措辞的条数。
  // resignation / trusted 在场时软抑制整行（ADR-0040：meta:denied 的识别延后一版）。
  const suppressed: string[] = [];
  if (mine.some((ep) => ep.kind === "resignation")) suppressed.push("resignation");
  if (mine.some((ep) => META_TRUSTED.test(ep.userStance ?? ""))) suppressed.push("trusted");
  const negation = mine.filter((ep) => META_NEGATION_KINDS.includes(ep.kind));
  if (negation.length > 0) {
    if (suppressed.length > 0) {
      suppressed.push("tolerance");
    } else {
      const accepted = negation
        .map((ep) => ({ ep, label: acceptLabel(ep.userStance ?? "") }))
        .filter((x) => x.label !== "" && quoteOf(x.ep) !== "")
        .sort((a, b) => (a.ep.at < b.ep.at ? 1 : a.ep.at > b.ep.at ? -1 : 0));
      const head = accepted[0];
      if (head) {
        rows.push({
          kind: "tolerance",
          label: head.label,
          count: accepted.length,
          total: negation.length,
          at: head.ep.at,
          quote: quoteOf(head.ep),
        });
      }
    }
  }

  const out: MetaPerceptionModel = { ...model, rows };
  if (suppressed.length > 0) out.suppressed = suppressed;
  return out;
}

/** 写库用：固定字段顺序的 JSON（同一份输入逐字节相同，便于比对与幂等断言）。 */
export function serializeMetaPerception(model: MetaPerceptionModel): string {
  const body: Record<string, unknown> = {
    windowStart: model.windowStart,
    windowEnd: model.windowEnd,
    rows: model.rows.map((row) => ({
      kind: row.kind,
      label: row.label,
      count: row.count,
      total: row.total,
      at: row.at,
      quote: row.quote,
    })),
    updatedAt: model.updatedAt,
  };
  if (model.suppressed && model.suppressed.length > 0) body.suppressed = model.suppressed.slice();
  return JSON.stringify(body);
}

/** 读库用：坏 JSON / 老空对象 / 形状不对一律返回 null（读侧据此整块不渲染）。 */
export function parseMetaPerceptionModel(raw: unknown): MetaPerceptionModel | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (text === "" || text === "{}") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const obj = parsed as { windowStart?: unknown; windowEnd?: unknown; rows?: unknown; updatedAt?: unknown; suppressed?: unknown };
  if (!Array.isArray(obj.rows)) return null;
  const rows: MetaPerceptionRow[] = [];
  for (const item of obj.rows) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const kind = r.kind;
    if (kind !== "expects_role" && kind !== "investment" && kind !== "tolerance") continue;
    rows.push({
      kind,
      label: typeof r.label === "string" ? r.label : "",
      count: typeof r.count === "number" ? r.count : Number.NaN,
      total: typeof r.total === "number" ? r.total : Number.NaN,
      at: typeof r.at === "string" ? r.at : "",
      quote: typeof r.quote === "string" ? r.quote : "",
    });
  }
  return {
    windowStart: typeof obj.windowStart === "string" ? obj.windowStart : "",
    windowEnd: typeof obj.windowEnd === "string" ? obj.windowEnd : "",
    rows,
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : "",
    ...(Array.isArray(obj.suppressed) ? { suppressed: obj.suppressed.filter((x): x is string => typeof x === "string") } : {}),
  };
}

/** ISO → 「MM-DD HH:mm」（UTC：进程时区不进判据，与 emotionStamp 同一口径）。 */
export function metaStamp(at: string): string {
  const ms = Date.parse(typeof at === "string" ? at : "");
  if (!Number.isFinite(ms)) return "";
  const iso = new Date(ms).toISOString();
  return iso.slice(5, 10) + " " + iso.slice(11, 16);
}

/**
 * 单行渲染。三要素缺一返回空串：
 *  - 数字：count/total 必须是 >=1 的整数，且 count <= total（衰减出来的 3.7 次在这里就出不去）；
 *  - 时刻：at 必须可解析；
 *  - 逐字引文：quote 非空。
 */
export function metaPerceptionRowLine(row: MetaPerceptionRow | null | undefined): string {
  if (!row || typeof row !== "object") return "";
  const count = row.count;
  const total = row.total;
  if (!Number.isInteger(count) || count < 1) return "";
  if (!Number.isInteger(total) || total < count) return "";
  const at = metaStamp(row.at);
  if (at === "") return "";
  const quote = oneLineText(row.quote);
  if (quote === "") return "";
  const label = oneLineText(row.label);
  if (row.kind === "expects_role") {
    if (label === "") return "";
    return `他 ${total} 次里 ${count} 次为「${label}」（最近 ${at}「${quote}」）`;
  }
  if (row.kind === "tolerance") {
    if (label === "") return "";
    return `他 ${total} 次纠正里 ${count} 次说「${label}」（最近 ${at}「${quote}」）`;
  }
  if (row.kind === "investment") {
    return `他来了 ${total} 次，最近 ${at}（「${quote}」）`;
  }
  return "";
}

/**
 * 注入面：最多 META_MAX_ROWS 行、合计不超过 META_MAX_CHARS 字。
 * 空窗 / 坏形状 / 三要素不全 → 返回空数组（调用方整块不写，不占位）。
 */
export function renderMetaPerceptionLines(
  model: string | MetaPerceptionModel | null | undefined,
  opts?: { maxRows?: number; maxChars?: number },
): string[] {
  const parsed = typeof model === "string" ? parseMetaPerceptionModel(model) : model ?? null;
  if (!parsed) return [];
  const maxRows = Math.max(0, Math.min(META_MAX_ROWS, opts?.maxRows ?? META_MAX_ROWS));
  const maxChars = Math.max(0, opts?.maxChars ?? META_MAX_CHARS);
  const out: string[] = [];
  let used = 0;
  for (const row of parsed.rows) {
    if (out.length >= maxRows) break;
    const line = metaPerceptionRowLine(row);
    if (line === "") continue;
    const add = out.length === 0 ? line.length : line.length + 1;
    if (used + add > maxChars) continue;
    out.push(line);
    used += add;
  }
  return out;
}
