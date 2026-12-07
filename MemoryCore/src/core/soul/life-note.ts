/**
 * 生活一条（W5 / ADR-0037）：把 soul_agent_life 的口味行从「卡面常驻装饰」改成
 * 「相关话题被想起的一条事实」。
 *
 * 病灶（第一性原理诊断 m02726）：生活四栏此前只进稳定段（6h 冻结卡），
 * 既不被话题触发、也读不到新行——她在过什么日子，只在卡面上当装饰出现。
 * 稳定段那份同时删掉：同一批事实印两遍时，模板句会盖过原话（W1 同款理由）。
 *
 * 判据（ADR-0032 A1/A3、ADR-0033 A1）：
 *   A1 只给数据与时点——一行只写「哪一天、她说过什么口味」，不下结论、不给指令；
 *   A2 一个事实一个权威源——口味行的唯一注入点在这里，稳定段不再印；
 *   A3 只在相关时出现——与本轮原话没有共同词就不注入（生活是被想起的，不是常驻的）。
 *
 * 不做的两件事：
 *   1. 不做「常驻一条最近的生活」兜底。没有话题关联时，那条对模型只是噪音，
 *      它还会把预算从记忆段挤走（volatile.maxChars 是固定天花板）。
 *   2. 不接 doings 栏。doings 是工作口径的「这两天在弄什么」，已由
 *      turn-state-assembler 的处境行承担；再进生活节就是同一件事说两遍。
 */
import { behaviorBigrams } from "./behavior-evidence.js";
import type { SoulAgentLifeField, SoulAgentLifeRow } from "../store/soul-event-types.js";

/** 整行上限：一行一说，超过就不像随口提起，而像清单。 */
export const LIFE_NOTE_MAX_CHARS = 80;

/** 进注入面的三栏。doings 不进（见文件头第 2 条）。 */
export const LIFE_NOTE_FIELDS: readonly SoulAgentLifeField[] = ["likes", "dislikes", "routine"];

const FIELD_LABEL: Readonly<Record<string, string>> = {
  likes: "喜欢",
  dislikes: "受不了",
  routine: "平常",
};

// 生活节不收工作口径（沿用 soul-prompt 的同一张表）：库里这些行是抽取时连工作一起收进来的。
const WORKISH =
  /(?:代码|部署|数据库|补丁|报表|分支|编译|接口|需求|上线|客户|评审|提交|版本|脚本|测试|重构|日志|配置|库的钥匙|仓库)/u;

/** 抽取时带上的口头尾巴（「…很治愈，投这个」）不是她的日子。 */
const NOTE_TAIL = /[，,](?:投这个|投它|就这个|这个好)[。！…]*$/u;
/** 观察行常以「我最喜欢…」开头，进注入面要去掉称谓语，只留事实。 */
const LEADING = /^(?:我)?(?:最)?(?:喜欢|爱|爱吃|受不了|反感|平常|通常|一般)[：:，,]?\s*/u;

export interface LifeNote {
  /** 已渲染好的一行（含标题外的短横线与日期）。 */
  text: string;
  lifeId: string;
  field: SoulAgentLifeField;
  /** 清洗后的陈述（不含日期与栏名），给测试与 trace 用。 */
  statement: string;
  /** 与本轮原话共同的二字词个数；0 表示不该注入。 */
  overlap: number;
}

function oneLine(text: string | null | undefined): string {
  return String(text ?? "").replace(/\s+/gu, " ").trim();
}

/** 去称谓语、去口头尾巴、折叠空白。清洗后为空 = 这行不进注入面。 */
export function cleanLifeStatement(raw: string | null | undefined): string {
  return oneLine(raw).replace(NOTE_TAIL, "").replace(LEADING, "").trim();
}

function monthDay(at: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/u.exec(String(at ?? ""));
  return m ? `${m[2]}-${m[3]}` : "";
}

/** 按长度上限整句丢尾：宁可少一句，不切半句。 */
function fitStatement(text: string, budget: number): string {
  if (budget <= 0) return "";
  if (text.length <= budget) return text;
  const cut = text.slice(0, budget);
  // 优先在标点处断，找得到就带上标点；找不到就整句丢（不切半句）。
  const at = Math.max(cut.lastIndexOf("，"), cut.lastIndexOf("、"), cut.lastIndexOf("；"), cut.lastIndexOf("。"));
  return at >= Math.floor(budget * 0.5) ? cut.slice(0, at) : "";
}

export interface SelectLifeNoteOptions {
  /** 本轮用户原话。空串 = 没有话题可比，直接不注入。 */
  focusText: string | null | undefined;
  /** 整行上限，缺省 LIFE_NOTE_MAX_CHARS。 */
  maxChars?: number;
}

/**
 * 挑一条与本轮话题最相关的生活事实。没有关联就返回 null（不是「返回最近一条」）。
 *
 * 排序：共同词多者优先 → 置信度高者优先 → 更新时间新者优先 → life_id 字典序（确定性，
 * 不依赖 store 的返回顺序——A4r4 那类「同一栏两条并存时选谁看运气」的坑不在注入面重演）。
 */
export function selectLifeNote(
  rows: ReadonlyArray<SoulAgentLifeRow> | null | undefined,
  opts: SelectLifeNoteOptions,
): LifeNote | null {
  const focus = behaviorBigrams(opts.focusText ?? "");
  if (focus.size === 0) return null;
  const budget = Math.max(20, Math.min(200, Math.floor(opts.maxChars ?? LIFE_NOTE_MAX_CHARS)));
  const seen = new Set<string>();
  const candidates: Array<LifeNote & { confidence: number; updatedAt: string }> = [];
  for (const row of rows ?? []) {
    if (String(row?.status ?? "active") !== "active") continue;
    const field = row?.field;
    if (!field || !LIFE_NOTE_FIELDS.includes(field)) continue;
    const statement = cleanLifeStatement(row.statement);
    if (statement.length < 2) continue;
    if (WORKISH.test(statement)) continue;
    // 同一句话在库里可能同时挂在两栏（抽取时都命中了），注入面只留一条。
    if (seen.has(statement)) continue;
    const words = behaviorBigrams(statement);
    let overlap = 0;
    for (const w of words) if (focus.has(w)) overlap += 1;
    if (overlap === 0) continue;
    seen.add(statement);
    const label = FIELD_LABEL[field] ?? field;
    const day = monthDay(row.updated_at || row.created_at);
    const prefix = day === "" ? `你自己说过 · ${label}：` : `${day} · 你自己说过，${label}：`;
    const body = fitStatement(statement, budget - prefix.length - 2);
    if (body === "") continue;
    candidates.push({
      text: `- ${prefix}${body}`,
      lifeId: String(row.life_id ?? ""),
      field,
      statement,
      overlap,
      confidence: Number.isFinite(row.confidence) ? Number(row.confidence) : 0,
      updatedAt: String(row.updated_at ?? ""),
    });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    if (b.overlap !== a.overlap) return b.overlap - a.overlap;
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
    return a.lifeId < b.lifeId ? -1 : a.lifeId > b.lifeId ? 1 : 0;
  });
  const best = candidates[0]!;
  return { text: best.text, lifeId: best.lifeId, field: best.field, statement: best.statement, overlap: best.overlap };
}

/** 生活段的渲染（含标题）。空输入返回空串——空节不占位。 */
export function renderLifeSection(note: LifeNote | null): string {
  if (note === null || note.text === "") return "";
  return ["## 【你最近在过的日子】", note.text].join("\n");
}
