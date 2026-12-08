import type { CoreTenant, IMemoryStore, SoulPersonRelationRow, SoulSnapshotRow } from "../store/types.js";
import type { SoulNarrativeRow } from "../store/soul-event-types.js";
import type { AgentProfileLike } from "./agent-profile.js";
import type { SoulGoalRow } from "../store/soul-event-types.js";
import type { CardRedline, CardSegment } from "./card.js";
import {
  CARD_V13_BLOCK_MAX_CHARS,
  CARD_V13_SCHEMA_VERSION,
  buildCardSegmentsV13,
  renderPersonaCardV13,
  type CardSegmentCoverage,
  type CardV13BlockMeta,
  type CardV13Line,
  type CardV13Mood,
  personStateLines,
  type CardV13PersonState,
  type CardV13Source,
  type CardV13Structured,
  type SoulCardV13Input,
} from "./card-v13.js";
import { DECLARED_LAYERS } from "./drift.js";
import {
  EMOTION_LIVE_HALF_LIVES,
  pickMoodBlend,
  renderMoodLine,
  type EmotionEvent,
  type SoulMoodState,
} from "./emotion.js";
// P7（2026-11-25）：注入面收成一段多节 MD（soul-prompt.ts；性格节 2026-12-07 移出，见 ADR-0033）。它是提示词里唯一的人格段，
// self/anchor/redline 三段保留只为口径兼容与诊断（插件 P7 起只读 prompt）。
import {
  renderSoulLiveBehavior,
  renderSoulPromptV1,
  type SoulPromptCounterpart,
  type SoulPromptExtras,
} from "./soul-prompt.js";
import { selectBehaviorRows } from "./behavior-evidence.js";
import { renderLifeSection, selectLifeNote } from "./life-note.js";
import { intentTurnLine } from "./intent-maintenance.js";
import { renderStanceLine, selectStanceShifts } from "./stance-shift.js";
import { renderRecurrenceLine, selectRecurrences } from "./recurrence.js";
import { renderPersuasionLine, selectPersuasion } from "./persuasion.js";
import { RECALL_CANDIDATES, arbitrateRecall } from "./recall-arbiter.js";
import { renderMissedAnswerLine, selectMissedAnswers } from "./missed-answer.js";
import { plainOpenLoops, selectOpenLoops } from "./open-loop.js";
import { DUE_SOON_MAX_LINES, DUE_SOON_WINDOW_HOURS, dueSoonLines } from "./due-soon.js";
import type { SoulAgentLifeRow } from "../store/soul-event-types.js";
import { reactionLinesFromEpisodes } from "./reaction.js";
import { selfModelCardLines } from "./self-model.js";
import { renderMetaPerceptionLines } from "./meta-perception.js";
import { renderSoulTurnState } from "./turn-state.js";
import { moodTrendCardLine, moodTrendFromEvents } from "./mood-trend.js";
// A2（r7a2 P1-4）：卡侧原先照抄 soul_mood_state.label（= 上一轮 appraisal 的 top 情绪名，如「意外」），
// 而尾巴侧按 (valence - baseline) 复核同向。于是同一秒里卡说「心里那点意外还在」、
// 尾巴说「平静」。修法是两边同源：2026-12-07（ADR-0032）起都读落库标签，派生档位名整体退场。
import { NARRATIVE_INJECT_MAX_LINES, NARRATIVE_LINE_MAX_CHARS, NARRATIVE_MAX_EVIDENCE, narrativeInjectionLines } from "./narrative.js";
import type { TraitLabelRow } from "./trait-drift.js";
import {
  HUMAN_MAX_LINES,
  OPEN_LOOPS_MAX,
  TRAIT_TOP_N,
  projectLabels,
  seedStateFromSeeds,
  SEED_LABELS,
  type AxisVector,
  type TraitLabelView,
} from "./traits.js";
// 阶段 1（本轮 P0）：六轴 → 行为参数。卡面「说话」块与违约检测共用这一份参数，不各写一套阈值。
import { moodToneFromMood, temperamentFromState } from "./temperament.js";
import type { PersonaItem, SoulEpisode, SoulLayer } from "./types.js";
import {
  PERSON_PROFILE_FIELDS,
  PERSON_PROFILE_FIELD_ORDER,
  PROFILE_SOURCE,
  isProfileFieldStale,
  isPersonProfileField,
  normalizeWhitespace,
  relationObjectIsNonPerson,
  stripProfileLabel,
} from "../person/profile.js";

/* —— 未完的事（openLoops）的时效 —— */
/**
 * 活跃窗（天）：超过这个天数没再活动的承诺不再每轮主动提，只有本轮原话撞上同话题时才补一条。
 * 与 OPEN_LOOPS_MAX 同一常量区（上限在 traits.ts，时效在这里），不进 config、不做开关。
 * 时效只决定这一轮注入什么，不改库：status 不写、行不删、不标 stale（她不说 ≠ 她忘了）。
 */
export const OPEN_LOOP_ACTIVE_DAYS = 14;
/** 读库倍数：旧口径只读 3 行等于无料可筛，多读几行才有活跃组可挑。 */
const OPEN_LOOP_SCAN_FACTOR = 4;
/** 到期的事最多念几条：它比「活跃窗内的旧事」更急，但也不该占满整条尾巴。 */
const DUE_LINES_MAX = 2;

/** 到期时刻 → 「MM-DD」（UTC 切片，与 intentStamp / metaStamp 同一口径）；不可解析返回空串。 */
function dueStampOf(dueAt: unknown): string {
  const ms = Date.parse(String(dueAt ?? ""));
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(5, 10) : "";
}

/**
 * 到期的事 → 注入行（ADR-0043）。只给数据与时点：`- MM-DD 到期：<逐字 title>`。
 * 不写「已逾期/失信」这类判词（与 open-loop.ts 7-10 行同一口径）；desire 不参与（due_at 恒 null）。
 */
export function dueOpenLoopLines(rows: readonly SoulGoalRow[], now: string): string[] {
  if (typeof now !== "string" || now.trim() === "") return [];
  const nowMs = Date.parse(now);
  if (!Number.isFinite(nowMs)) return [];
  const out: string[] = [];
  for (const row of rows ?? []) {
    const kind = String(row?.kind ?? "");
    if (kind !== "plan" && kind !== "commitment") continue;
    const dueMs = Date.parse(String(row?.due_at ?? ""));
    if (!Number.isFinite(dueMs) || dueMs > nowMs) continue;
    const stamp = dueStampOf(row?.due_at);
    const title = String(row?.title ?? "").replace(/\s+/gu, " ").trim();
    if (stamp === "" || title === "") continue;
    out.push("- " + stamp + " 到期：" + title);
    if (out.length >= DUE_LINES_MAX) break;
  }
  return out;
}

/**
 * 重述章的证据映射（ADR-0039 C2）：渲染前必须拿到 >=2 条真证据 id，渲染器才肯出这一行。
 * 只读 retrospective_revision 的章——普通周章不需要映射，别为它多打一轮库。
 */
export async function collectNarrativeEvidence(
  store: SoulCardStorePort,
  tenant: CoreTenant,
  rows: readonly SoulNarrativeRow[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (typeof store.listSoulNarrativeEvidence !== "function") return out;
  for (const row of rows ?? []) {
    if (String(row.revision_kind ?? "weekly") !== "retrospective_revision") continue;
    try {
      const evidence = (await Promise.resolve(store.listSoulNarrativeEvidence(tenant, String(row.chapter_id)))) ?? [];
      const ids = evidence
        .map((item) => String(item.event_id ?? ""))
        .filter((id) => id !== "")
        .slice(0, NARRATIVE_MAX_EVIDENCE);
      if (ids.length > 0) out.set(String(row.chapter_id), ids);
    } catch {
      // 读不到证据 → 这条重述章这轮不渲染（C2 的本意：没人给它证据就不该进卡）。
    }
  }
  return out;
}

/**
 * 卡组装（S2）：把「表单设定 + 层条目 + 特质投影 + 心境/未完的事」拼成两通道的文本。
 *
 * 两条铁律：
 *   1) 只读渲染——assembleSoulCard({persist:false}) 不写任何表，GET 端点据此做到无副作用。
 *   2) 落账只在 tick 末——persist:true 且 hash/正文与上一版不同，才追加 soul_snapshots 一行。
 *      v13 没有「权重变化 < 0.05 复用上一版」的旁路：正文由九块按同一份输入确定性渲染。
 *
 * 卡本体（通道 A）是 v13 九块散文（card-v13.ts），不含 openLoops：那段是通道 B 每轮随心境一起拼的。
 */

export interface SoulCardAssembly {
  version: number;
  hash: string;
  text: string;
  chars: number;
  /**
   * 身份段（注入在最前面的稳定段）：她是谁 + 关系两段，P5 起不含读法常量。
   * 与 `text` 的关系：`text` 是卡面，identity 是它的正文；红线自 P5 起单独成段。
   * 生活/现在/记得/最近的变化只存在于 `text` 与块元数据里，从不进注入面。
   */
  identity: CardSegment;
  /**
   * 末尾锚（每轮末尾的极短复述）：六轴句 + 收尾句「照这张卡来 / 用你自称」，≤460 字。
   * 空时 `text:"" / chars:0 / hash:""`，原因见其 warnings（不塞占位标题）。
   */
  anchor: CardSegment;
  /**
   * 红线段（P5）：声明层安全红线，随卡变化，注册在锚之后、固定契约段之前。
   * 它必须留在注入面（红线是逐条不可协商的东西），但不能再占卡面字数——
   * 卡面禁令字占比 ≤10%（L6.5）与「who 120 + relation 80」在算术上容不下它。
   */
  redline: CardSegment;
  /**
   * self 段（P6）：第一人称的她自己 —— 她是谁 / 她怎么说话 / 她怎么选 / 她和他之间 / 她正在过的日子。
   * 它是 identity 的长版，只进提示词、不印在卡面上（卡面 text 仍只有两段）。
   * 声明层有红线时，这一段的末尾补一句第一人称的身份陈述，红线段不再单独念「不承认自己是 AI」。
   */
  self: CardSegment;
  /**
   * P7（2026-11-25）：注入面的唯一人格段 —— 多节 MD（身份/样子/说话习惯/
   * 绝对禁止/情绪是活的/生活/记忆/最后自检）。插件只注册这一段，self/anchor/
   * redline 三段从此只作诊断与口径兼容，不再单独注册。
   */
  prompt: CardSegment;
  /**
   * 段覆盖率（A4r2 环2）：证明「chars 是卡面大小，不是注入量」。
   * 卡面只有她是谁 + 关系两段，其余九块都不进提示词；读者注（读法）自 P5 起已移出卡面与注入面，readerNoteChars 恒为 0
   * （读法常量已移出卡面与注入面），保留字段只为口径兼容。
   */
  coverage: CardSegmentCoverage;
  labels: Array<{ label: string; act: number; gloss?: string }>;
  warnings: string[];
  /** 块 id → 来源。九块（省略的块记 "absent"）。 */
  sources: Record<string, CardV13Source>;
  /** 九块的元数据（id/标题/字数/来源/置信/证据回指/块级警告）。 */
  blocks: CardV13BlockMeta[];
  /** 渲染器版本。 */
  schema: "13";
  /** 渲染结果与上一版快照不同（tick 会因此追加一行）。 */
  dirty: boolean;
  /** 底色是否非空：判据 10 的「有底色」依据。 */
  seeded: boolean;
  /** 卡快照的元信息（写进 payload_json 的 meta，可审计；不参与注入正文）。 */
  meta: { nameSource: SoulCardNameSource };
}

/**
 * 名字只认一级：declared ── 表单声明（meta_agent_persona.name）。
 * 没有声明就渲染骨架「（未命名）」+ 保留一句 warning。
 *
 * 2026-11-07 复核（task-27/A1）：原来的第三级「观察」已删除——从 L1 里用
 * `我叫X / 叫我X / 我的名字是X` 猜 agent 的名字，会把 assistant **解释正则**的
 * 正文当成自述（生产 agt-bbr29z58s2 的名字因此被换成了正则解释里的那个词）。名字是身份声明，
 * 只能由人在表单里给；从对话里推断等于把「谁」交给一句恰好匹配的话。
 */
export type SoulCardNameSource = "declared" | "skeleton";

export interface SoulTurnAssembly {
  text: string;
  openLoops: string[];
  /**
   * 2026-11-27（用户 m01230「要每轮实时」）：第四、五段由尾巴每轮现渲染，与 text 分开给。
   * 插件按段的形态注入（各带 ## 【…】 头），旧调用方不读这个字段就逐字不变。
   */
  sections?: { behavior?: string; life?: string };
}

export interface SoulCardStorePort {
  listSoulPersona?: IMemoryStore["listSoulPersona"];
  /** P2：结构化的「谁—什么关系—谁」事实（卡的 relationship 段按 persons 过滤后只读这里）。 */
  listSoulPersonRelations?: IMemoryStore["listSoulPersonRelations"];
  /** P2：person_key → 展示名（唯一名字来源；解析不到就省略关系行，不回退 obj_name）。 */
  listSoulPersons?: IMemoryStore["listSoulPersons"];
  readSoulTraitState?: IMemoryStore["readSoulTraitState"];
  listSoulTraitLabels?: IMemoryStore["listSoulTraitLabels"];
  readLastSoulSnapshot?: IMemoryStore["readLastSoulSnapshot"];
  writeSoulSnapshot?: IMemoryStore["writeSoulSnapshot"];
  readSoulState?: IMemoryStore["readSoulState"];
  listSoulPromises?: IMemoryStore["listSoulPromises"];
  /** P5：慢心境当前行；缺实现时「现在」回退 soul_state 的即时读数（标 derived）。 */
  readSoulMoodState?: IMemoryStore["readSoulMoodState"];
  /** P5：心境三账（appraisal/regulation/decay）。尾巴的跨轮方向只从这里读——soul_state 每租户一行，读不出前几轮。 */
  listSoulMoodEvents?: IMemoryStore["listSoulMoodEvents"];
  /** P2：连续关系状态（信任/亲近/尊重/亏欠）；只写有行的轴，缺行不补默认值。 */
  listSoulPersonStates?: IMemoryStore["listSoulPersonStates"];
  /**
   * P7（2026-11-26）：情绪的原始行。注入面的「五维 + 综合情绪分析」只从这里取——
   * soul_state 每租户一行，只留最后一条的标签和强度，取不到 appraisal 四维与对象。
   */
  listSoulEmotions?: IMemoryStore["listSoulEmotions"];
  /** P3：本轮工作锚；读侧按 now 过滤过期行。 */
  getSoulWorkingState?: IMemoryStore["getSoulWorkingState"];
  /** P3：目标层；卡只接 active/blocked，终态不复活。 */
  listSoulGoals?: IMemoryStore["listSoulGoals"];
  /** P4：自我模型；低置信度行进 memory 块并自带「（推测）/（没验过）」。 */
  listSoulSelfModel?: IMemoryStore["listSoulSelfModel"];
  /** P4：校准原始行；卡面与每轮尾巴按域写把握度（数字可由这些行复算）。 */
  listSoulCalibration?: IMemoryStore["listSoulCalibration"];
  /** P6：自传章节（只取 active 且过显著度门；低显著章仍可按 chapterId 查到，只是不注入）。 */
  listSoulNarrativeChapters?: IMemoryStore["listSoulNarrativeChapters"];
  /** P6：章节 → 事件 id，卡面据此把自传指回 soul_events。 */
  listSoulNarrativeEvidence?: IMemoryStore["listSoulNarrativeEvidence"];
  /** P6：注入记账（只在 persist 的 tick 路径调用，GET 卡无副作用）。 */
  touchSoulNarrativeAccess?: IMemoryStore["touchSoulNarrativeAccess"];
  /**
   * B1/B4（2026-11-23）：事件层读面。「性格」块里的反应规则（「被追责的时候，我先说清改到哪一步」）
   * 只能由事件聚合出来——人格行池里没有这种形态（生产 104 条 active 行里条件-反应对 0 条）。
   * 缺实现 = 不聚反应规则，卡上不写这一种句子（不拿旧数据编）。
   */
  listSoulEpisodes?: IMemoryStore["listSoulEpisodes"];
  /**
   * P2（2026-11-24）：她自己的生活观察行（soul_agent_life）。
   * 缺实现 = 生活块只用设定层（旧行为，逐字节不变），绝不拿推断冒充自述。
   */
  listSoulAgentLife?: IMemoryStore["listSoulAgentLife"];
}

export interface AssembleSoulCardOptions {
  store: SoulCardStorePort;
  tenant: CoreTenant;
  readAgentProfile?: (agentId: string) => Promise<AgentProfileLike | null>;
  now?: string;
  /** true = tick 末落快照；false = 纯读（HTTP GET）。 */
  persist?: boolean;
  /**
   * 在场者 person_key 列表（阶段 2 / P2-A）：只保留这些人的「关于你」行。
   * `undefined` = 不按人过滤（旧行为，逐字节不变）；`[]` = 不留任何人的档案行。
   *
   * 跨人共性（collective）**未实现**（2026-11-18 收敛）：写侧 human 层是单写者
   * （人物档案提炼器），每行必须带 meta.person.key，`sqlite.ts` 的 ownedUpsert 与
   * `gates.ts` 的 human_writer_removed 都硬拒无主人的行。所以读侧不再假装
   * 「空 person_key = 恒在场的全局共性行」：按人过滤时无主行一律丢弃（fail-closed，
   * 避免把某个具体人的事实漏给另一个人）；不传 persons 时旧行仍照常渲染（向后兼容）。
   */
  persons?: string[];
}

/**
 * 两行是否近同义（Round7 A1 复核）。
 *
 * 旧实现只去「完全相同的字符串」，生产卡里因此同时出现「自己跑过才算数 / 亲跑出来的才算数 /
 * 他点的每一处我都亲手跑过才算数」三条同族句，以及两条近同义 voice 同进「说话」块。
 * 这里用字符二元组 Jaccard 做确定性去重：同一件事换个说法会被折叠，用词相近但语义不同的句子
 * （阈值以下）仍然保留。纯函数、无模型调用。
 */
export function nearDuplicateText(a: string, b: string, threshold = 0.72): boolean {
  const grams = (s: string): Set<string> => {
    const clean = s.replace(/[\s\p{P}\p{S}]+/gu, "");
    const out = new Set<string>();
    for (let i = 0; i + 1 < clean.length; i += 1) out.add(clean.slice(i, i + 2));
    if (out.size === 0 && clean !== "") out.add(clean);
    return out;
  };
  const clean = (s: string): string => s.replace(/[\s\p{P}\p{S}]+/gu, "");
  const ga = grams(a);
  const gb = grams(b);
  if (ga.size === 0 || gb.size === 0) return false;
  let inter = 0;
  for (const g of ga) if (gb.has(g)) inter += 1;
  const jaccard = inter / (ga.size + gb.size - inter);
  // A1 Round19 复核：近同义折叠曾把「不替人承诺」与「替人承诺」判成同一句（LCS 4/5），
  // 否定词被当成普通字面重合。否定是语义翻转，不是措辞差异：两侧否定标记数不同时，
  // 只接受几乎逐字相同（Jaccard ≥ 0.92），否则一律不折叠。
  const negations = (s: string): number => (s.match(/[不别勿没未无非]|禁止|避免|拒绝|杜绝/gu) ?? []).length;
  if (negations(a) !== negations(b) && jaccard < 0.92) return false;
  if (jaccard >= threshold) return true;
  // A1 Round7 复核：改写留下的同族句常常只换开头几个字（「自己跑过才算数」/「亲跑出来的才算数」/
  // 「他点的每一处我都亲手跑过才算数」），Jaccard 只有 0.19–0.40，0.72 一条都挡不住。
  // 再加一条「较短句有多大比例按顺序出现在较长句里」（LCS 比）的护栏：≥0.6 且两句都不短于 8 字、
  // Jaccard ≥0.18 才算近同义。仍是词面判据，不是语义判据——阈值与局限写在 docs §5.9。
  const ca = clean(a);
  const cb = clean(b);
  const shorter = ca.length <= cb.length ? ca : cb;
  const longer = ca.length <= cb.length ? cb : ca;
  if (shorter.length < 8 || jaccard < 0.18) return false;
  const lcs = (s: string, t: string): number => {
    const prev = new Array<number>(t.length + 1).fill(0);
    for (let i = 1; i <= s.length; i += 1) {
      let diag = 0;
      for (let j = 1; j <= t.length; j += 1) {
        const keep = prev[j] ?? 0;
        prev[j] = s[i - 1] === t[j - 1] ? diag + 1 : Math.max(keep, prev[j - 1] ?? 0);
        diag = keep;
      }
    }
    return prev[t.length] ?? 0;
  };
  return lcs(shorter, longer) / shorter.length >= 0.6;
}

/**
 * voice 层条目 → 卡行（2026-11-23）：与 cardLinesFromItems 同一条筛选与排序，只是不把
 * meta.fewShot 丢掉。上一版这里返回 string[]，抽取时过闸门的逐字原话（persona.ts:115 落库）
 * 就在装配这一步被类型抹掉，卡上一条原话都没有——「说话」块只剩形容词。
 * 只对 voice 层开这个口子：别的层没有 fewShot 语义。
 */
export function cardLinesFromVoiceItems(
  items: ReadonlyArray<PersonaItem>,
  maxLines = HUMAN_MAX_LINES,
): CardV13Line[] {
  const picked = cardLinesFromItems(items, ["voice"], maxLines);
  if (picked.length === 0) return [];
  const shots = new Map<string, string[]>();
  for (const item of items) {
    if (item.layer !== "voice") continue;
    const raw = (item.meta ?? {}).fewShot;
    if (!Array.isArray(raw)) continue;
    const quotes: string[] = [];
    for (const q of raw) {
      const text =
        typeof q === "string"
          ? q
          : typeof (q as { quote?: unknown })?.quote === "string"
            ? String((q as { quote: string }).quote)
            : "";
      const clean = text.replace(/\s+/gu, " ").trim();
      if (clean !== "") quotes.push(clean);
    }
    if (quotes.length > 0) shots.set(String(item.text ?? "").replace(/\s+/gu, " ").trim(), quotes);
  }
  return picked.map((text) => {
    const quotes = shots.get(text);
    return quotes && quotes.length > 0 ? { text, fewShot: quotes } : { text };
  });
}

/**
 * voice 层全部条目上的逐字原话（不限于最后进卡的那几行）。
 *
 * C3（2026-11-23 复核）：原话是语体证物，不该被「这句话本身有没有进卡」牵连。
 * 生产 voice 层 3 行各带 2 条逐字原话，其中两行因近同义被判重掉，
 * 它们身上的 4 条原话跟着一起消失——而这几条恰恰是「他真这么说话」的唯一硬证据。
 * 这里把所有 voice 条目的原话按出现顺序摊平、去重，交给卡的说话块按名额取用。
 */
export function voiceQuoteCorpus(items: ReadonlyArray<PersonaItem>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (item.layer !== "voice") continue;
    const raw = (item.meta ?? {}).fewShot;
    if (!Array.isArray(raw)) continue;
    for (const q of raw) {
      const text =
        typeof q === "string"
          ? q
          : typeof (q as { quote?: unknown })?.quote === "string"
            ? String((q as { quote: string }).quote)
            : "";
      const clean = text.replace(/\s+/gu, " ").trim();
      if (clean === "" || seen.has(clean)) continue;
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

/** 层条目 → 卡行：只取还能进注入的状态，最近的在前，去重、截断、单行化。 */
export function cardLinesFromItems(
  items: ReadonlyArray<PersonaItem>,
  layers: ReadonlyArray<SoulLayer>,
  maxLines = HUMAN_MAX_LINES,
): string[] {
  const wanted = new Set<string>(layers);
  const rows = items
    .filter((i) => wanted.has(i.layer))
    // 声明层（boundary/values/narrative）的 frozen 只是「漂移记账留下的痕迹」，不是「判定失效」：
    // persona.ts 的 freezeItem 顺手写 validTo=此刻，若只按 validTo 拦，boundary 4 行全被拦掉、
    // values 18 行整层消失、卡上只剩 block_omitted（A1 Round7 起多次复现，R32 实测定论：库里这三层
    // 带 validTo 的行 supersededBy 命中 0 条，全是漂移冻结顺手写的，没有一条是被结论合并取代的）。
    .filter((i) => i.state === "active" || i.state === "degraded" || (i.state === "frozen" && DECLARED_LAYERS.has(i.layer) && typeof i.supersededBy !== "string"))
    // A1 Round20/21：validTo 是「判定失效的时刻」，读侧 soul-person-endpoint.ts 已跳过它；
    // 卡侧过去只按 state 注入（2026-11-19 复核 human active 5 条里 0 条带 validTo，此过滤是防回归）。
    // 空白/空串视为没有失效期（复活分支 delete 字段，历史行可能留空），与读侧 trim 后同判。
    // 例外只放行「声明层的纯冻结」（无 supersededBy）：被结论合并/超量取代的行有替补，必须继续按失效期出局；
    // identity/self/voice/human 这些「挣来的」层被冻就是真失效，不放行。
    .filter((i) => typeof i.validTo !== "string" || i.validTo.trim() === "" || (DECLARED_LAYERS.has(i.layer) && i.state === "frozen" && typeof i.supersededBy !== "string"))
    // A1 Round7：原来纯按 lastEvidenceAt 排序，一条新铸的 identity 句（1 条证据）会把 4 条证据的
    // 老准则挤出 300 字窗口——71 分钟里「性格」三行整窗换了两套。改成「证据条数 → 权重 → 最近」，
    // 新句要攒够证据才能进窗（stickiness 优先于 novelty）。
    // A1（r7a1）：active 必须先于 degraded。degraded 是「正在退场」的行，却天然攒了更多证据
    // （一条关系聊六轮就是 6 条），旧实现只看证据条数 → 刚长出来的 active 结论结构上永远追不上。
    // 生产实测：卡里「后来补上了」全程不出现，两条 11-09 的 degraded 老行在 1271 版快照里各出镜 104/102 次，
    // 而 11-20 新长出的三条 active（带修复结论）0 次。sticky 是「别被新句挤掉」，不是「让退场的压住现行的」。
    .sort((a, b) => {
      const da = a.state === "active" ? 1 : 0;
      const db = b.state === "active" ? 1 : 0;
      if (da !== db) return db - da;
      const ea = a.evidenceIds?.length ?? 0;
      const eb = b.evidenceIds?.length ?? 0;
      if (ea !== eb) return eb - ea;
      const wa = Number(a.weight ?? 0);
      const wb = Number(b.weight ?? 0);
      if (wa !== wb) return wb - wa;
      return a.lastEvidenceAt < b.lastEvidenceAt ? 1 : a.lastEvidenceAt > b.lastEvidenceAt ? -1 : 0;
    });
  const out: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const text = String(row.text ?? "").replace(/\s+/gu, " ").trim();
    if (text === "" || seen.has(text)) continue;
    // A1 Round7：完全同文之外，近同义句也不重复占位（每层都可能有改写/合并留下的同族行）。
    if (out.some((kept) => nearDuplicateText(kept, text))) continue;
    seen.add(text);
    out.push(text);
    if (out.length >= maxLines) break;
  }
  return out;
}

/**
 * 「最近的变化」块的预算仲裁（2026-11-20，判据3 的观测补口）。
 *
 * 章节行排在 persona narrative 层之前是设计（章节比旧自述行更贴近「最近」），但两边的上限
 * 撞在一起：`narrativeInjectionLines` 最多 2 条（narrative.ts 的 NARRATIVE_INJECT_MAX_LINES），
 * 而 `recentBlock` 只取前 2 行（card-v13.ts），于是章节一旦满额，persona narrative 层
 * **永远轮不到**——生产实测 narrative 5 行 0 行进卡，卡上「最近的变化」全是章节。
 *
 * 这里给 persona narrative 保底 1 行，并且**按块预算反推章节行长度**：章节行自身 140 字上限 +
 * persona 行 120~150 字，加起来早就超过「最近的变化」块的 230 字，只换名额不压长度的话
 * capBlockLines 会从尾部删行，删的正是刚保进来的 persona 行（2026-11-20 生产实测就是这么被吃掉的）。
 * 所以：保留最新一章（超预算就压短），后面接 persona 首行；预算连一章都放不下就只留 persona 行。
 * 纯函数，不改其余顺序，没有 persona 行时原样返回（不为保底而造行）。
 */
/** 章节行保底进卡时可压缩到的最短长度：再短就只剩省略号，宁可不留这一行。 */
const NARRATIVE_RESERVE_MIN_CHAPTER_CHARS = 16;

export function withNarrativeReserve(
  lines: ReadonlyArray<{ text: string; evidenceIds?: string[] }>,
  chapterCount: number,
  limits: { blockMaxChars: number; chapterMaxChars: number },
): Array<{ text: string; evidenceIds?: string[] }> {
  const out = lines.map((entry) => ({ ...entry }));
  const chapters = Math.min(2, Math.max(0, Math.trunc(chapterCount)));
  if (chapters === 0) return out;
  const personaLine = out[chapters];
  if (!personaLine) return out;
  const newest = out[0] as { text: string; evidenceIds?: string[] };
  // 只让出名额是不够的：章节行本身就有 140 字上限，两条加起来常常超过「最近的变化」块的 230 字，
  // 直接换人会让 capBlockLines 把排在后面的那一行（也就是刚保进来的人格行）再截掉——等于没保。
  // 所以按块预算反推章节行可用长度，超了就把最新一章压短，两边都留在块内。
  const roomForChapter = limits.blockMaxChars - personaLine.text.length - 1;
  const allowed = Math.min(limits.chapterMaxChars, roomForChapter);
  if (allowed < NARRATIVE_RESERVE_MIN_CHAPTER_CHARS) return [personaLine];
  if (newest.text.length <= allowed) return [newest, personaLine];
  const cut = `${newest.text.slice(0, allowed - 1).trimEnd()}…`;
  return [{ ...newest, text: cut }, personaLine];
}

/**
 * 层级静默丢弃的告警（2026-11-20，判据1/判据3 观测补口）。
 *
 * 生产实测：values 层 19 行（1 active + 18 frozen），唯一 active 行带 validTo（被结论合并取代），
 * 于是 `cardLinesFromItems` 把它整层过滤干净——卡上八层实际只渲染七层，而 `block_omitted`
 * 只在「整块连一条来源都没有」时才触发，卡面上**零痕迹**。表现与「这一层本来就没内容」
 * 完全同形，属观测盲区（A1 攻击2 的复现路径）。
 *
 * 这里按「层有候选行、但一行都没进卡」出告警，带各状态计数，让卡自身说明白
 * 「这层是被谁挡下的」而不是悄悄消失。纯函数、不改注入内容。
 */
export function layerSuppressionNotices(
  items: ReadonlyArray<PersonaItem>,
  layers: ReadonlyArray<SoulLayer>,
): string[] {
  const notices: string[] = [];
  for (const layer of layers) {
    const rows = items.filter((i) => i.layer === layer);
    if (rows.length === 0) continue;
    if (cardLinesFromItems(items, [layer]).length > 0) continue;
    const byState = new Map<string, number>();
    for (const r of rows) byState.set(r.state, (byState.get(r.state) ?? 0) + 1);
    const withValidTo = rows.filter((r) => typeof r.validTo === "string" && r.validTo !== "").length;
    const states = [...byState.entries()].map(([s, n]) => `${s}=${n}`).join(",");
    notices.push(`layer_suppressed:${layer}(rows=${rows.length} states=${states} validTo=${withValidTo})`);
  }
  return notices;
}

function toLabelViews(
  rows: ReadonlyArray<TraitLabelRow>,
  declared: ReadonlySet<string>,
  weights: ReadonlyMap<string, number>,
): TraitLabelView[] {
  return rows.map((r) => ({
    label: r.label,
    direction: r.direction,
    act: 0,
    evidence: r.evidence,
    status: r.status,
    ...(declared.has(r.label)
      ? { declared: true, ...(weights.has(r.label) ? { declaredWeight: weights.get(r.label) as number } : {}) }
      : {}),
    // 卡的 gloss 只认库里这一份（含自生长标签）；空串=没写，交给 card.ts 回退种子。
    ...(r.gloss ? { gloss: r.gloss } : {}),
  }));
}

/** 已落库卡的元信息（v12/v13 都按这几个字段认；旧 slot 快照不算）。 */
export interface ParsedCardSnapshot {
  version: number;
  hash: string;
  text: string;
  chars: number;
  acts: Record<string, unknown>;
  labels: unknown[];
  warnings: string[];
  signature: string;
}

/** 上一版卡的 payload 解析；不是卡快照（旧 slot 快照）就当没有上一版。 */
const ANCHOR_LINE = /比基线(偏沉|偏轻|还算稳)[，,]\s*([^。]+?)。/u;

/**
 * R26-2：从上一张卡正文里取出锚段档位，供 card-v13.pickBand 做滞回。
 * 只认完整锚句；旧快照没有锚句时返回 undefined（首张语义，不做假状态）。
 */
export function previousAnchorOf(text: string | null | undefined): { tone?: string; energy?: string } | undefined {
  const raw = typeof text === "string" ? text : "";
  const m = ANCHOR_LINE.exec(raw);
  if (!m) return undefined;
  const tone = m[1];
  const energy = m[2];
  return { tone, ...(energy !== "" ? { energy } : {}) };
}

export function parsePreviousCard(row: SoulSnapshotRow | null | undefined): ParsedCardSnapshot | null {
  if (!row?.payload_json) return null;
  try {
    const parsed = JSON.parse(row.payload_json) as { kind?: string } & Partial<ParsedCardSnapshot>;
    if (parsed?.kind !== "persona-card") return null;
    if (typeof parsed.text !== "string" || typeof parsed.hash !== "string") return null;
    return {
      version: typeof parsed.version === "number" ? parsed.version : Number(row.version ?? 0),
      hash: parsed.hash,
      text: parsed.text,
      chars: typeof parsed.chars === "number" ? parsed.chars : parsed.text.length,
      acts: parsed.acts ?? {},
      labels: Array.isArray(parsed.labels) ? parsed.labels : [],
      warnings: Array.isArray(parsed.warnings) ? parsed.warnings : [],
      signature: typeof parsed.signature === "string" ? parsed.signature : "",
    };
  } catch {
    return null;
  }
}

/** 读最近一版已落库卡的元信息（version/hash/chars）；无卡或旧格式快照 → null。 */
export async function readPersistedCardMeta(
  store: SoulCardStorePort,
  tenant: CoreTenant,
): Promise<{ version: number; hash: string; chars: number } | null> {
  try {
    if (typeof store.readLastSoulSnapshot !== "function") return null;
    const row = await store.readLastSoulSnapshot(tenant);
    const prev = parsePreviousCard(row ?? null);
    if (!prev) return null;
    return { version: prev.version, hash: prev.hash, chars: prev.chars };
  } catch {
    return null;
  }
}

/**
 * buildCardInput 的输出：只做「层条目 → 卡行」的过滤与单行化，不渲染。
 * v13 的 renderPersonaCardV13 自己消费 human/relationship 行与 profileWarnings；
 * 其余字段（selfHistory/autobiography/labels/state）保留给 buildCardInput 的
 * 既有调用方（卡行过滤的单测与关系 fail-closed 单测）。
 */
export interface CardInput {
  profile: {
    name: string;
    nameSource: "declared" | "skeleton";
    pronoun?: string;
    selfImage?: string;
    voice?: string;
    purpose?: string;
    /** 载体面（H）：形象/常驻场景/随身物 —— 设定里唯一能看到「长什么样、待在哪儿、带着什么」的字段。 */
    appearance?: string;
    habitat?: string;
    belongings?: string;
    /** 生活面（P2）：喜欢/受不了/平常在干什么。 */
    likes?: string;
    dislikes?: string;
    routine?: string;
    redlines?: CardRedline[];
  };
  labels: ReturnType<typeof projectLabels>;
  /**
   * E3/E4：正文专用的一阶证物（不过 act 门槛，只要有 gloss 且没 dormant）。
   * labels 是面板口径 top-5，「例外」那条 act 天生最低，永远进不了 labels；见 card-v13 的 traitLines。
   */
  traitEvidence?: ReturnType<typeof projectLabels>;
  human?: string[];
  relationship?: string[];
  selfHistory?: string[];
  autobiography?: string;
  version: number;
  state?: AxisVector;
  /** A7：过期字段与结构化关系警告。 */
  profileWarnings?: string[];
}

export function buildCardInput(args: {
  profile: AgentProfileLike | null;
  labels: ReturnType<typeof projectLabels>;
  /** E3/E4：正文专用的一阶特质证物（不过 act 门槛）；缺省回落 labels。 */
  traitEvidence?: ReturnType<typeof projectLabels>;
  items: ReadonlyArray<PersonaItem>;
  version: number;
  state?: AxisVector;
  /** person_key 列表；undefined = 不按人过滤（向后兼容）。 */
  persons?: string[];
  /**
   * P2：按人过滤时关系段的唯一来源（由 assembleSoulCard 从 soul_person_relation 读好后传入）。
   * persons===undefined 时忽略；已给 persons 但没给这里 = 关系段为空（fail-closed，不漏全局 persona 行）。
   */
  structuredRelationship?: string[];
  /** P2：结构化关系层的 warnings（person_unresolved 等），与 profileWarnings 合并进卡。 */
  structuredWarnings?: string[];
  /** A7：判定档案行 TTL 的「现在」；缺省取当前时间。 */
  now?: string;
}): CardInput {
  const { profile, labels, traitEvidence, items, version, state, persons } = args;
  const nowIso = args.now ?? new Date().toISOString();
  const narrative = cardLinesFromItems(items, ["narrative"], HUMAN_MAX_LINES);
  // per-person 过滤（P2-A，2026-11-18 收敛为 fail-closed）：
  //   - persons === undefined → 不过滤（旧行为，输出必须逐字节不变）；
  //   - 按人过滤时，只有 person_key 在 persons 里的行在场；
  //   - 无主行（旧合并行 / meta 缺失）不再被当成「恒在场的全局共性行」——
  //     跨人共性未实现，读侧不能用兜底把无主行漏给任意一个人。
  const personFilter = (it: PersonaItem): boolean => {
    if (persons === undefined) return true;
    const key = personKeyOfItem(it);
    if (key === "") return false;
    return persons.includes(key);
  };

  // A7：人物档案行按字段 TTL 判过期——过期不渲染（不是删行：库里留着做审计与「后来又被提到」的复活），
  // 过期字段名以 `profile_stale:<field>` 进 warnings，让调用方看得出「档案里少了哪一栏、为什么少」。
  const staleFields = new Set<string>();
  // A4r4 缺陷 C：同一 person 的同一栏并行两行时，先按确定性规则收敛成一条再渲染。
  const deduped = dedupeProfileFields(items);
  const fieldConflicts = deduped.conflicts;
  const cardItems = deduped.items;
  const freshFilter = (it: PersonaItem): boolean => {
    const meta = it.meta as { source?: unknown; profileField?: unknown; evidence?: unknown } | undefined;
    if (!meta || meta.source !== PROFILE_SOURCE) return true;
    if (!isPersonProfileField(meta.profileField)) return true;
    const field = meta.profileField;
    const evidence = Array.isArray(meta.evidence) ? meta.evidence : [];
    const first = evidence[0] as { at?: unknown } | undefined;
    const evidenceAt = typeof first?.at === "string" && first.at !== "" ? first.at : it.updatedAt;
    if (!isProfileFieldStale({ field, evidenceAt, nowIso })) return true;
    staleFields.add(field);
    return false;
  };

  // 名字只认声明（task-27/A1）：观察名通道已删，参数里不再有第二来源。
  const resolvedName = profile?.name?.trim() ?? "";
  const input: CardInput = {
    profile: {
      name: resolvedName,
      nameSource: resolvedName !== "" ? "declared" : "skeleton",
      ...(profile?.pronoun ? { pronoun: profile.pronoun } : {}),
      ...(profile?.selfImage ? { selfImage: profile.selfImage } : {}),
      ...(profile?.voice ? { voice: profile.voice } : {}),
      ...(profile?.purpose ? { purpose: profile.purpose } : {}),
      ...(profile?.appearance ? { appearance: profile.appearance } : {}),
      ...(profile?.habitat ? { habitat: profile.habitat } : {}),
      ...(profile?.belongings ? { belongings: profile.belongings } : {}),
      ...(profile?.likes ? { likes: profile.likes } : {}),
      ...(profile?.dislikes ? { dislikes: profile.dislikes } : {}),
      ...(profile?.routine ? { routine: profile.routine } : {}),
      // 红线在 v13 的边界块里 clamp（≤30 行/单行≤120/总≤2600），这里只透传 active。
      ...(profile?.redlines?.length ? { redlines: profile.redlines.filter((r) => r.active) } : {}),
    },
    labels,
    ...(traitEvidence ? { traitEvidence } : {}),
    human: cardLinesFromItems(
      filterPersonaItems(cardItems, ["human"], (it) => personFilter(it) && freshFilter(it)),
      ["human"],
      HUMAN_MAX_LINES,
    ),
    // P2：一旦按人过滤，relationship 只能来自结构化关系边（soul_person_relation）。
    // 旧的 persona relationship 行 `meta.object` 是展示名（「用户」「何晨」）而不是 person_key，
    // 在这里继续渲染会把 A 的关系史漏进 B 的卡——按人过滤时宁可空段（fail-closed）。
    // persons===undefined 的旧调用保持逐字节不变（仍读 persona 行）。
    relationship:
      persons === undefined
        ? cardLinesFromItems(items, ["relationship"], HUMAN_MAX_LINES)
        : (args.structuredRelationship ?? []),
    selfHistory: cardLinesFromItems(items, ["identity", "self"], HUMAN_MAX_LINES),
    ...(narrative.length > 0 ? { autobiography: narrative.join("\n") } : {}),
    version,
    ...(state ? { state } : {}),
  };
  const profileWarnings = [
    ...Array.from(staleFields).sort().map((f) => `profile_stale:${f}`),
    // A4r4 缺陷 C：库里同一栏有多行时自陈，不静默挑一条。
    ...fieldConflicts.map((f) => `profile_field_conflict:${f}`),
    ...(args.structuredWarnings ?? []),
  ];
  return profileWarnings.length > 0 ? { ...input, profileWarnings } : input;
}

/**
 * 组装卡（唯一实现路径，spec §11 阶段 3）。
 *
 * 正文是九块（第一眼/生活/性格/说话/我们/现在/记得/边界/最近的变化），读声明层、
 * soul_persona、soul_state、特质投影，以及阶段 2/3 接上的结构化层（person_state、
 * mood_state、working_state、goals、person_relation）。写法受 spec §7 纪律约束：
 * 说「你」不说「用户」、不写 Markdown、不造样品台词、缺来源的块整块省略。
 * 没有 v12 兜底、没有开关：这里返回什么，注入出去的就是什么。
 */
/**
 * R24-1：把 meta.lastDrift 收窄成可落盘的形状——只认显式字段，不原样透传 meta
 * （meta 里还有 object/validTo 等生命周期键，透传等于把内部结构泄进快照）。
 */
function driftProvenance(it: PersonaItem): Record<string, unknown> | undefined {
  const raw = (it.meta as { lastDrift?: Record<string, unknown> } | undefined)?.lastDrift;
  if (!raw || typeof raw !== "object") return undefined;
  const out: Record<string, unknown> = {};
  for (const key of ["score", "track", "verdict", "at", "method", "anchorKey"] as const) {
    const v = raw[key];
    if (typeof v === "string" || typeof v === "number") out[key] = v;
  }
  // A1（2026-11-20）：migrated = 这次投票是否真落了一条 drift 账本行。
  // 账本只记迁移、lastDrift 每次投票都写，缺这个标记读的人无法区分「漂移过并落账」与「只是被投票过」。
  if (typeof raw.migrated === "boolean") out.migrated = raw.migrated;
  const ids = raw.anchorIds;
  if (Array.isArray(ids)) {
    const kept = ids.filter((x): x is string => typeof x === "string" && x !== "").slice(0, 8);
    if (kept.length > 0) out.anchorIds = kept;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** R24-1：provenance.items 只收会进注入渲染的层，且每条只留归因必需字段（上限 60 条）。 */
const PROVENANCE_LAYERS = new Set<SoulLayer>([
  "voice",
  "identity",
  "self",
  "values",
  "boundary",
  "relationship",
  "narrative",
  "human",
]);
/** 快照里每条事实最多留几个出处；超出的用 evidenceTotal 标出总数（R29）。 */
const PROVENANCE_EVIDENCE_MAX = 5;

const PROVENANCE_MAX_ITEMS = 60;

/**
 * 2026-11-27（用户 m01230「要每轮实时」）：标签面板的视图与六轴投影原来只长在 assembleSoulCard 里，
 * 现在 /v3/soul/turn 每轮也要印「我的性格」节，两边必须是同一份投影——抽成两个纯函数，
 * 卡与尾巴共用，杜绝「卡说严谨 0.61、尾巴说 0.50」这种对同一件事两个答案。
 */
function traitViewsOf(
  profile: AgentProfileLike | null,
  labelRows: ReadonlyArray<TraitLabelRow>,
): TraitLabelView[] {
  const declared = new Set((profile?.traits ?? []).map((t) => t.label));
  const declaredWeights = new Map((profile?.traits ?? []).map((t) => [t.label, t.weight] as const));
  const rowLabels = new Set(labelRows.map((r) => r.label));
  return [
    ...toLabelViews(labelRows, declared, declaredWeights),
    ...SEED_LABELS.filter((s) => declared.has(s.label) && !rowLabels.has(s.label)).map((s) => ({
      label: s.label,
      direction: s.direction,
      act: 0,
      evidence: 0,
      status: "seed",
      declared: true,
      ...(declaredWeights.has(s.label) ? { declaredWeight: declaredWeights.get(s.label) as number } : {}),
      gloss: s.gloss,
    })),
  ];
}

/** 投影层：E3/E4 的 gloss 回填 + top-N 正文取料（两路：卡用 top-N，正文取料用 showThreshold 0）。 */
function traitSurfaceOf(
  state: AxisVector,
  views: ReadonlyArray<TraitLabelView>,
): { projected: ReturnType<typeof projectLabels>; traitEvidence: ReturnType<typeof projectLabels> } {
  // E3/E4（2026-11-23）：投影层只算 act，gloss 在 projectLabels 的返回里会被丢掉——
  // 而 gloss 是标签唯一的一阶证物，卡上要落「底子上，我…」与「但也有例外：…」两行就只能这里补回来。
  const glossOf = new Map(
    views.filter((v) => (v.gloss ?? "") !== "").map((v) => [v.label, v.gloss as string] as const),
  );
  const withGloss = (rows: ReturnType<typeof projectLabels>) =>
    rows.map((label) => (glossOf.has(label.label) ? { ...label, gloss: glossOf.get(label.label) as string } : label));
  const projected = withGloss(projectLabels(state, views).slice(0, TRAIT_TOP_N));
  // E3/E4：正文取料换一路——不 slice 到 top-5、也不要求 act 过 show 门槛，只要求「有 gloss」。
  const traitEvidence = withGloss(projectLabels(state, views, { showThreshold: 0 }));
  return { projected, traitEvidence };
}

export async function assembleSoulCard(opts: AssembleSoulCardOptions): Promise<SoulCardAssembly> {
  const { store, tenant, readAgentProfile, now = new Date().toISOString(), persist = false, persons } = opts;

  const persisted =
    typeof store.readLastSoulSnapshot === "function"
      ? ((await Promise.resolve(store.readLastSoulSnapshot(tenant))) ?? null)
      : null;
  const previous = parsePreviousCard(persisted);
  // R26-2：锚句滞回要上一档。快照正文是唯一持久化的渲染态，从上一张卡里解析出档位，
  // 不新开列也不信任内存（重启后照样成立）。
  const previousAnchor = previousAnchorOf(previous?.text);
  const persistedVersion = typeof persisted?.version === "number" ? persisted.version : 0;

  // 表单读不到不该让整张卡消失（fail-open 的一层）：降级为 null，正文只剩观察层与红线。
  let profile: AgentProfileLike | null = null;
  if (readAgentProfile) {
    try {
      profile = (await readAgentProfile(tenant.agentId)) ?? null;
    } catch {
      profile = null;
    }
  }
  const items =
    typeof store.listSoulPersona === "function" ? ((await Promise.resolve(store.listSoulPersona(tenant))) ?? []) : [];
  const traitState =
    typeof store.readSoulTraitState === "function" ? await Promise.resolve(store.readSoulTraitState(tenant)) : null;
  // 标签面板读失败与档案同口径：fail-open（降级为空表），不让 /card 与 /turn 变 503。
  // /v3/soul/labels 仍然透出 503（那里读失败就是答案），两条读路径的语义要分开（A2 Round20）。
  let labelRows: Awaited<ReturnType<NonNullable<typeof store.listSoulTraitLabels>>> = [];
  if (typeof store.listSoulTraitLabels === "function") {
    try {
      labelRows = ((await Promise.resolve(store.listSoulTraitLabels(tenant))) ?? []) as typeof labelRows;
    } catch {
      labelRows = [];
    }
  }

  // 底色仍按 v12 的口径投影（声明标签豁免证据门 + 种子兜底）：v13 正文不写数值，
  // 但 labels/seeded 还要如实上报给面板与 trait-state 屏。
  // 2026-11-27：视图与投影抽成 traitViewsOf/traitSurfaceOf，与 /v3/soul/turn 的实时性格节共用同一份。
  const views: TraitLabelView[] = traitViewsOf(profile, labelRows);
  const state = traitState?.state ?? seedStateFromSeeds(profile?.traits ?? []);
  const { projected, traitEvidence } = traitSurfaceOf(state, views);

  const structured = await readStructuredRelationship(store, tenant, persons);
  // P6 §4.8：自传章节进「最近」块。只取 active 且过显著度门的章（遗忘 = 衰减到门以下停止注入，
  // 不是删行——listSoulNarrativeChapters 仍能查到），最多 2 条；证据按 chapterId 回查事件 id，
  // 这样卡面上的每一章都指得回 soul_events，而不是一段无法核对的自述。
  const narrativeRows =
    typeof store.listSoulNarrativeChapters === "function"
      ? ((await Promise.resolve(store.listSoulNarrativeChapters(tenant, { status: "active", limit: 50 }))) ?? [])
      : [];
  // ADR-0039 C2：重述章必须有 >=2 条真证据才渲染。证据必须在渲染前读出来喂给渲染器——
  // 渲染后再回查只能补面板，重述行在生产就一直不出现（这正是缺口）。普通周章不需要映射。
  const narrativeEvidence = await collectNarrativeEvidence(store, tenant, narrativeRows);
  const narrativeLines = narrativeInjectionLines(narrativeRows, {
    now,
    limit: NARRATIVE_INJECT_MAX_LINES,
    evidenceIdsByChapter: narrativeEvidence,
  });
  // 面板要的「每章证据」：重述章已在渲染前读过，周章在这里按「真正进卡的行」补读一次——
  // 只读渲染出来的那 1-2 行，不为 50 个候选逐个打库。
  const chapterEvidence = new Map<string, string[]>(narrativeEvidence);
  if (typeof store.listSoulNarrativeEvidence === "function") {
    for (const entry of narrativeLines) {
      if (chapterEvidence.has(entry.chapterId)) continue;
      try {
        const evidence = (await Promise.resolve(store.listSoulNarrativeEvidence(tenant, entry.chapterId))) ?? [];
        const ids = evidence
          .map((item) => String(item.event_id ?? ""))
          .filter((id) => id !== "")
          .slice(0, NARRATIVE_MAX_EVIDENCE);
        if (ids.length > 0) chapterEvidence.set(entry.chapterId, ids);
      } catch {
        // 补不到证据就只出文本：证据回指是面板的核对面，丢了不影响这一行的真伪。
      }
    }
  }
  // access 记账只在 persist 的 tick 路径发生：GET /v3/soul/card 的无副作用契约不能被「读一次加一次」破坏。
  if (persist && narrativeLines.length > 0 && typeof store.touchSoulNarrativeAccess === "function") {
    try {
      await Promise.resolve(store.touchSoulNarrativeAccess(tenant, narrativeLines.map((entry) => entry.chapterId), { now }));
    } catch {
      // access 只是显著度加成，写失败不影响本次注入。
    }
  }
  const input = buildCardInput({
    profile,
    labels: projected,
    traitEvidence,
    items,
    version: persistedVersion,
    state,
    now,
    ...(persons === undefined ? {} : { persons }),
    ...(structured ? { structuredRelationship: structured.lines, structuredWarnings: structured.warnings } : {}),
  });
  const cardName = profile?.name?.trim() ?? "";
  const nameSource: SoulCardNameSource = cardName !== "" ? "declared" : "skeleton";

  // 行 → 证据回指：buildCardInput 只给字符串，这里按「单行化后的文本」回查同一条 PersonaItem 的
  // evidenceIds。找不到（声明层行、被过滤掉的行）就空着，不硬编一个 id 上去。
  const evidenceIndex = new Map<string, string[]>();
  for (const it of items) {
    const text = String(it.text ?? "").replace(/\s+/gu, " ").trim();
    if (text === "" || evidenceIndex.has(text)) continue;
    const ids = (it.evidenceIds ?? []).slice(0, 3);
    if (ids.length > 0) evidenceIndex.set(text, ids);
  }
  const line = (text: string, fewShot?: string[]): CardV13Line => {
    const ids = evidenceIndex.get(text) ?? [];
    return {
      text,
      ...(ids.length > 0 ? { evidenceIds: ids } : {}),
      ...(fewShot && fewShot.length > 0 ? { fewShot } : {}),
    };
  };

  // 心境：与尾巴同源（A2 D2）。soul_state.valence/arousal 与 soul_mood_state 是两条通道：
  // 前者由 worker 的心境积分写，后者是同一积分的落地行；一旦两者分叉（实测同刻差 0.59、
  // 符号相反），卡和尾巴就会对同一心境给出两个答案——A2 复投把这条列为 FAIL 依据。
  // 这里按 turn-state-assembler.ts:239-257 同口径：有 mood 行就用它按半衰期衰减到 now，
  // 没有则退回 soul_state 现值；基线只认 soul_state（mood 行没有基线列）。
  const stateRow =
    typeof store.readSoulState === "function" ? await Promise.resolve(store.readSoulState(tenant)) : null;
  const sampleCount = Number(stateRow?.sampleCount ?? 0);
  const moodRow =
    typeof store.readSoulMoodState === "function" ? await Promise.resolve(store.readSoulMoodState(tenant)) : null;
  const baselineValence = Number(stateRow?.baselineValence ?? 0);
  const baselineArousal = Number(stateRow?.baselineArousal ?? 0.3);
  const moodNowMs = Date.parse(now);
  const moodUpdatedMs = Date.parse(String(moodRow?.updated_at ?? ""));
  const moodDtHours =
    Number.isFinite(moodUpdatedMs) && Number.isFinite(moodNowMs)
      ? Math.max(0, (moodNowMs - moodUpdatedMs) / 3600000)
      : 0;
  const moodHalfLifeRaw = Number(moodRow?.half_life_hours ?? 0);
  const moodHalfLife = moodHalfLifeRaw > 0 ? moodHalfLifeRaw : 48;
  // 与 emotion.ts「2 指数 + 6 个半衰期即过期」同口径：过期只给基线底色，不把旧情绪装成现在。
  const moodStale = moodRow !== null && moodDtHours > 6 * moodHalfLife;
  const moodDecay = Math.pow(2, -moodDtHours / moodHalfLife);
  // 过期（>6 个半衰期）只给基线底色，不把旧心境装成「现在」；无 mood 行才退回 soul_state 现值。
  const curValence =
    moodRow === null
      ? Number(stateRow?.valence ?? 0)
      : moodStale
        ? baselineValence
        : baselineValence + (Number(moodRow.valence ?? baselineValence) - baselineValence) * moodDecay;
  const curArousal =
    moodRow === null
      ? Number(stateRow?.arousal ?? 0.3)
      : moodStale
        ? baselineArousal
        : baselineArousal + (Number(moodRow.arousal ?? baselineArousal) - baselineArousal) * moodDecay;
  // A2（2026-11-18 复核）：过期情绪 ≠「还在」。worker 在 top 过期时只把 intensity 清空、
  // 保留 label/object（worker.ts:2695-2698）；读面若照样渲染，10-20 的「不安」衰减到 1e-71
  // 仍会永久写成「心里那点不安还在」。这里要求「有强度 + 未过期」才让 label/object 进卡。
  const cardEmotion =
    stateRow?.emotionLabel && Number(stateRow.emotionIntensity ?? 0) > 0.01
      ? {
          label: String(stateRow.emotionLabel),
          intensity: Number(stateRow.emotionIntensity ?? 0),
          at: String(stateRow.emotionAt ?? ""),
        }
      : null;
  // ADR-0032：不再按年龄/半衰期判死。强度门之外，年龄由卡面自带的时刻承担（读到几点就是几点）。
  const cardEmotionLive = cardEmotion !== null && cardEmotion.intensity > 0.01;
  const mood: CardV13Mood | null =
    stateRow && sampleCount > 0
      ? {
          valence: curValence,
          arousal: curArousal,
          baselineValence,
          baselineArousal,
          ...(cardEmotionLive
            ? {
                emotionLabel: cardEmotion!.label,
                emotionIntensity: cardEmotion!.intensity,
                emotionAt: cardEmotion!.at,
                ...(stateRow?.updatedAt ? { emotionWrittenAt: String(stateRow.updatedAt) } : {}),
                ...(stateRow.emotionObject ? { emotionObject: String(stateRow.emotionObject) } : {}),
              }
            : {}),
        }
      : null;

  // 阶段 2：结构化层。缺实现/缺行就省略，绝不补默认值或占位文本。
  const structuredFacts = persons === undefined ? null : await readStructuredCardFacts(store, tenant, persons);
  const workingRow =
    typeof store.getSoulWorkingState === "function"
      ? await Promise.resolve(store.getSoulWorkingState(tenant, { now }))
      : null;
  const goalRows =
    typeof store.listSoulGoals === "function"
      ? ((await Promise.resolve(store.listSoulGoals(tenant, { limit: 60 }))) ?? [])
      : [];

  const structuredGoals = goalRows
    .filter((goal) => (goal.status === "active" || goal.status === "blocked") && String(goal.title ?? "").trim() !== "")
    .sort(
      (a, b) =>
        Number(b.priority ?? 0) - Number(a.priority ?? 0) ||
        String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? "")),
    )
    .slice(0, 4)
    .map((goal) => ({
      goalId: String(goal.goal_id),
      title: String(goal.title).trim(),
      status: goal.status as "active" | "blocked",
      ...(goal.blocked_reason ? { blockedReason: String(goal.blocked_reason) } : {}),
      priority: Number(goal.priority ?? 0),
      ...(goal.source_event_id ? { evidenceIds: [goal.source_event_id] } : {}),
    }));

  const openQuestions = parseStringList(workingRow?.open_questions_json);
  const currentFocus = String(workingRow?.current_focus ?? "").trim();
  const working =
    workingRow && (currentFocus !== "" || openQuestions.length > 0 || workingRow.current_goal_id)
      ? {
          ...(currentFocus !== "" ? { currentFocus } : {}),
          openQuestions,
          ...(workingRow.current_goal_id ? { currentGoalId: String(workingRow.current_goal_id) } : {}),
        }
      : null;

  // A2r5/D3：心境的行为落点。用与上面同一条衰减后的现值（curValence/curArousal）与同一份基线，
  // 翻成「这会儿话怎么收」；没有样本（sampleCount=0）时 mood 为 null，这一档也返回 null，不写空壳。
  const moodTone = mood === null ? null : moodToneFromMood(mood);

  // A2 Round25（r25b-a2 CP4）：结构化心境也要吃「样本数为 0 就不造句」这条门。
  // 尾巴侧（下方 mood）早有该门，卡侧 structured mood 却没有，于是同一轮里
  // 卡说「比基线还算稳」、尾巴说「还没有形成可说的底子」——两条通道互相打脸。
  const moodState = moodRow && sampleCount > 0
    ? {
        // ADR-0032：label 是模型自评的读数（自由文本），原样带出，不再按偏离改写成档位词。
        label: String(moodRow.label ?? "").trim(),
        // 与尾巴同源：这里给的是「衰减到现在」的现值，不是落库那一刻的读数
        //（旧实现直接把 moodRow.valence 塞进 structured.mood，卡上的「现在」段
        // 就永不衰减，与尾巴的 48h 半衰期对不上）。
        valence: curValence,
        arousal: curArousal,
        intensity: Number(moodRow.intensity ?? 0),
        causeEventIds: parseIdList(moodRow.cause_event_ids_json),
        ...(moodRow.updated_at ? { updatedAt: String(moodRow.updated_at) } : {}),
      }
    : null;

  // DD4（2026-11-23）：稳定卡也要能看出「这几轮往哪走」。方向只从账本读（soul_state 每租户一行，
  // 读不出前几轮），且卡面上写的是不带数字的版本——次数与净和留给每轮尾巴。
  let cardTrendLine: string | null = null;
  if (typeof store.listSoulMoodEvents === "function") {
    try {
      const moodEvents =
        (await Promise.resolve(store.listSoulMoodEvents(tenant, { limit: 12, kind: "appraisal" }))) ?? [];
      // DD4 生产实测（2026-11-23）：这里只取 12 行，而 moodTrendFromEvents 的缺省 maxEvents 是 8，
      // 于是最近 8 行的净和 -0.0314 没过 ±0.05 的门，卡上根本没有趋势句——探针按 9 行算却能得出
      // 「这几轮净往下，还没回头。」。取多少行就要按多少行判，否则「窗口」被悄悄截短一半。
      cardTrendLine = moodTrendCardLine(
        moodTrendFromEvents(
          moodEvents.map((row) => ({
            at: String(row.at ?? ""),
            kind: String(row.kind ?? ""),
            deltaValence: Number(row.delta_valence ?? 0),
            label: row.label ?? null,
          })),
          { maxEvents: 12 },
        ),
      );
    } catch {
      cardTrendLine = null;
    }
  }

  const structuredInput: CardV13Structured = {
    ...(persons === undefined ? {} : { personScoped: true }),
    ...(structuredFacts && structuredFacts.relations.length > 0 ? { relations: structuredFacts.relations } : {}),
    ...(structuredFacts && structuredFacts.personStates.length > 0
      ? { personStates: structuredFacts.personStates }
      : {}),
    ...(moodState ? { mood: moodState } : {}),
    ...(working ? { working } : {}),
    ...(structuredGoals.length > 0 ? { goals: structuredGoals } : {}),
    ...(previousAnchor ? { previousAnchor } : {}),
  };

  // P4 §4.5：自我模型行进 memory（lines.self 的最前面）——低置信度的行自带「（推测）/（没验过）」，
  // 不另开第十块（九块固定会改 spec/预算/卡测）；memory 块只取前 3 行，所以最多放 2 条，留一行给原有 self。
  const selfModelRows =
    typeof store.listSoulSelfModel === "function"
      ? ((await Promise.resolve(store.listSoulSelfModel(tenant, { limit: 20 }))) ?? [])
      : [];
  const selfModelLines: CardV13Line[] = selfModelCardLines(selfModelRows, 2).map((entry) =>
    entry.evidenceIds && entry.evidenceIds.length > 0
      ? { text: entry.text, evidenceIds: entry.evidenceIds }
      : { text: entry.text },
  );

  // P4 §4.5：校准行只给「记得」块用（按域写把握度），不新开第十块；
  // 传原始行而不是 aggregate，句中的次数/均值必须能被读侧复算；
  // 读满 store 上限（5000）而不是默认 500，避免某个域的次数被窗口截断后
  // 卡上写「3 次里成了 3 次」而库里其实有更多次。
  const calibrationRows =
    typeof store.listSoulCalibration === "function"
      ? ((await Promise.resolve(store.listSoulCalibration(tenant, { limit: 5000 }))) ?? [])
      : [];
  // B1/B4：把事件层聚成「什么情形 → 我一贯怎么应」。只读、纯函数聚合（reaction.ts），
  // 不到跨会话稳定（cases>=2 且跨>=2 个会话）就不出句——一次是偶然，两次跨会话才是习惯。
  const reactions =
    typeof store.listSoulEpisodes === "function"
      ? reactionLinesFromEpisodes((await Promise.resolve(store.listSoulEpisodes(tenant, { limit: 500 }))) ?? [])
      : [];
  // C3：原话证物独立于「哪几行句子活下来」，见 voiceQuoteCorpus 注释。
  const voiceQuotes = voiceQuoteCorpus(items);

  // P2（2026-11-24）：她自己的生活观察行（soul_agent_life）。
  // 只在设定栏为空时由 lifeBlock 使用；这里按栏预分组，只留 active，每栏最多 3 条
  // （渲染侧只取第一条，多取的留给后续轮次替换，不在渲染里做选择）。
  // 读失败当作没有：生活块是锦上添花，不该因为一张新表读不到就让整卡组装失败。
  const lifeRows =
    typeof store.listSoulAgentLife === "function"
      ? await Promise.resolve(store.listSoulAgentLife(tenant, { status: "active", limit: 60 })).catch(() => [])
      : [];
  const lifeObserved =
    lifeRows.length === 0
      ? undefined
      : {
          likes: lifeRows.filter((r) => r.field === "likes").slice(0, 3).map((r) => r.statement),
          dislikes: lifeRows.filter((r) => r.field === "dislikes").slice(0, 3).map((r) => r.statement),
          routine: lifeRows.filter((r) => r.field === "routine").slice(0, 3).map((r) => r.statement),
          // P6（2026-11-25）：第四栏「这两天在弄什么」。前三栏是她不变的属性，
          // 这一栏是她正在过的日子——卡上「我这两天…」那一行只从这里来。
          doings: lifeRows.filter((r) => r.field === "doings").slice(0, 3).map((r) => r.statement),
        };

  const v13Input: SoulCardV13Input = {
    profile: {
      name: cardName,
      nameSource,
      ...(profile?.pronoun ? { pronoun: profile.pronoun } : {}),
      ...(profile?.selfImage ? { selfImage: profile.selfImage } : {}),
      ...(profile?.voice ? { voice: profile.voice } : {}),
      ...(profile?.purpose ? { purpose: profile.purpose } : {}),
      ...(profile?.appearance ? { appearance: profile.appearance } : {}),
      ...(profile?.habitat ? { habitat: profile.habitat } : {}),
      ...(profile?.belongings ? { belongings: profile.belongings } : {}),
      ...(profile?.likes ? { likes: profile.likes } : {}),
      ...(profile?.dislikes ? { dislikes: profile.dislikes } : {}),
      ...(profile?.routine ? { routine: profile.routine } : {}),
      // P2（2026-11-24）：观察层生活事实。渲染侧只在设定栏为空时才用它（见 lifeBlock）。
      ...(lifeObserved ? { lifeObserved } : {}),
      ...(profile?.redlines?.length ? { redlines: profile.redlines.filter((r) => r.active) } : {}),
    },
    lines: {
      human: (input.human ?? []).map((text) => line(text)),
      // 关系行本阶段仍不过滤 person_key（meta.object 存的是展示名，不是 person_key，见 buildCardInput 注释）。
      relationship: (input.relationship ?? []).map((text) => line(text)),
      identity: cardLinesFromItems(items, ["identity"]).map((text) => line(text)),
      values: cardLinesFromItems(items, ["values"]).map((text) => line(text)),
      boundary: cardLinesFromItems(items, ["boundary"]).map((text) => line(text)),
      // voice 保留 meta.fewShot：卡的「说话」块要靠逐字原话承载语体（见 cardLinesFromVoiceItems 注释）。
      voice: cardLinesFromVoiceItems(items).map((entry) => line(entry.text, entry.fewShot)),
      self: [...selfModelLines, ...cardLinesFromItems(items, ["self"]).map((text) => line(text))],
      // 章节行排在人格层 narrative 之前：「最近」块只取前 2 行，章节比旧的自述行更贴近「最近的变化」。
      // 但章节满 2 条时人格层永远轮不到（2026-11-20 实测 narrative 5 行 0 行进卡），所以过一道
      // withNarrativeReserve：章节占满时让出第 2 个名额给人格层首行，两边都不整层消失。
      narrative: withNarrativeReserve(
        [
          ...narrativeLines.map((entry) => {
            const ids = chapterEvidence.get(entry.chapterId) ?? [];
            return ids.length > 0 ? { text: entry.text, evidenceIds: ids } : { text: entry.text };
          }),
          ...cardLinesFromItems(items, ["narrative"]).map((text) => line(text)),
        ],
        narrativeLines.length,
        { blockMaxChars: CARD_V13_BLOCK_MAX_CHARS.recent, chapterMaxChars: NARRATIVE_LINE_MAX_CHARS },
      ),
    },
    mood,
    structured: structuredInput,
    labels: projected,
    traitEvidence: input.traitEvidence ?? projected,
    ...(reactions.length > 0 ? { reactions } : {}),
    // C3：语体证物取全部 voice 条目的原话（见 voiceQuoteCorpus 注释），不是只取进卡那几行的。
    ...(voiceQuotes.length > 0 ? { voiceQuotes } : {}),
    calibration: calibrationRows,
    // 六轴 → 行为参数。真源是上面那行 state（soul_trait_state 当前值优先，没有行才用 traits 种子态）。
    // P6（2026-11-25）：这组参数不再写成卡上那句话（轴漂移改由账本读数承担），
    // 只留给判侧用：sentenceMax 判句长、temperamentViolations 判「说的和卡上声明相抵」。
    temperament: temperamentFromState(state),
    // A2r5/D3：与 temperament 并列的第二类行为输入——一个是「平时」，一个是「这会儿」。
    moodTone,
    ...(cardTrendLine !== null ? { moodTrendLine: cardTrendLine } : {}),
    version: persistedVersion,
    now,
  };

  const rendered = renderPersonaCardV13(v13Input);
  // A1r5（2026-11-23）：段级丢弃过去只挂在 identity.warnings / anchor.warnings 里，顶层 warnings 展开的是
  // rendered.warnings（= 块级 + 整卡预算），于是「身份段超过 1000 字，丢掉块：说话」这类事在 /v3/soul/card 上
  // 完全看不见（生产实测 5 张卡如此，其中 3 张读法要求「说话方式必须遵守」而该块已被裁掉）。
  const segments = buildCardSegmentsV13(v13Input);

  // P7（2026-11-25）：注入面唯一的人格段。素材全部来自上面同一份输入，不再各取一套：
  //  六轴 → state（现值优先）；情绪三维 → curValence/curArousal + stateRow.dominance；
  //  综合情绪 → moodState（已按偏离复核过的 label 与衰减后强度）；底子 → baselineToneOf。
  // 「之前在做的事情」取工作锚 + doings + 进行中目标，按这个顺序排（越靠前越近）。
  const recentWorkSeen = new Set<string>();
  const recentWork: string[] = [];
  for (const row of [
    working?.currentFocus ?? "",
    ...(lifeObserved?.doings ?? []),
    ...structuredGoals.map((goal) => goal.title),
  ]) {
    const t = String(row).trim();
    if (t === "" || recentWorkSeen.has(t)) continue;
    recentWorkSeen.add(t);
    recentWork.push(t);
  }
  // 【关于对面】要讲真正坐对面的人，素材是 soul_person + 关系边 + 四轴状态 + human 档案行。
  const counterpart = await readCounterpartFacts(store, tenant, persons, structuredFacts);
  const promptExtras: SoulPromptExtras = {
    recentWork,
    ...(counterpart === null ? {} : { counterpart }),
  };
  const promptSegment = renderSoulPromptV1(v13Input, promptExtras);

  const warnings = [
    ...rendered.warnings,
    ...segments.identity.warnings,
    ...segments.anchor.warnings,
    ...segments.redline.warnings,
    ...segments.self.warnings,
    ...promptSegment.warnings,
    ...(input.profileWarnings ?? []),
    ...(structuredFacts?.warnings ?? []),
    // 观测补口：有候选行却没进卡的层，必须在卡自己的 warnings 里留名（见 layerSuppressionNotices）。
    ...layerSuppressionNotices(items, ["identity", "values", "boundary", "voice", "narrative", "human"]),
  ];
  if (persons !== undefined && persons.length > 0) {
    const scoped = filterPersonaItems(items, ["human"], (it) => {
      const key = personKeyOfItem(it);
      return key !== "" && persons.includes(key);
    });
    if (scoped.length === 0) {
      // 不再宣称「只含全局共性行」：无主行已被过滤掉，这句话必须与读侧行为一致。
      warnings.push("关于你：participants（" + persons.join("、") + "）在 human 层没有可用的档案行（跨人共性未实现，不做全局行兜底）");
    }
  }

  const dirty = previous ? previous.hash !== rendered.hash || previous.text !== rendered.text : true;
  const version = persistedVersion + (persist && dirty ? 1 : 0);

  if (persist && dirty && typeof store.writeSoulSnapshot === "function") {
    const payloadJson = JSON.stringify({
      kind: "persona-card",
      schema: CARD_V13_SCHEMA_VERSION,
      version,
      hash: rendered.hash,
      text: rendered.text,
      chars: rendered.chars,
      labels: projected,
      warnings: [...new Set(warnings)],
      blocks: rendered.blocks,
      sources: rendered.sources,
      identity: segments.identity,
      anchor: segments.anchor,
      redline: segments.redline,
      self: segments.self,
      prompt: promptSegment,
      coverage: segments.coverage,
      meta: { nameSource },
      // 版本链要能归因到「哪次漂移/哪条输入」：6 轴当前值与本轮投影标签必须落盘。
      traits: state,
      traitLabels: projected.map((p) => ({ label: p.label, act: p.act, evidence: p.evidence, status: p.status })),
      // R24-1：版本链要能追到「哪条输入导致哪次漂移」——逐条出处 + 最近一次漂移锚一起落盘。
      // 只落渲染用到的层、每条只留 itemId/state/evidenceIds/lastEvidenceAt/drift，避免快照膨胀。
      provenance: {
        render: { at: now, version, hash: rendered.hash, schema: CARD_V13_SCHEMA_VERSION },
        items: items
          .filter((it) => PROVENANCE_LAYERS.has(it.layer))
          .slice(0, PROVENANCE_MAX_ITEMS)
          .map((it) => {
            const drift = driftProvenance(it);
            return {
              layer: it.layer,
              itemId: it.itemId,
              state: it.state,
              // R29：截断要看得见——超出 PROVENANCE_EVIDENCE_MAX 时保留前 N 条并标出总条数，
              // 否则读快照的人只看到 5 条，会以为这条事实只有 5 个出处（r28c-a1 的 63/128 条就属此类）。
              ...(it.evidenceIds && it.evidenceIds.length > 0
                ? it.evidenceIds.length > PROVENANCE_EVIDENCE_MAX
                  ? {
                      evidenceIds: it.evidenceIds.slice(0, PROVENANCE_EVIDENCE_MAX),
                      evidenceTotal: it.evidenceIds.length,
                    }
                  : { evidenceIds: it.evidenceIds }
                : {}),
              ...(it.lastEvidenceAt ? { lastEvidenceAt: it.lastEvidenceAt } : {}),
              ...(drift ? { drift } : {}),
            };
          }),
      },
      ...(persons === undefined ? {} : { persons }),
    });
    await Promise.resolve(
      store.writeSoulSnapshot(tenant, {
        ts: now,
        contentHash: rendered.hash,
        payloadJson,
        reasonCode: "render",
        reasonDetail: "soul tick 末组装：卡文本变化才落行（含 6 轴与标签投影）",
        slotsJson: JSON.stringify({
          kind: "persona-card",
          version,
          hash: rendered.hash,
          traits: state,
          labels: projected.map((p) => ({ label: p.label, act: p.act, status: p.status })),
        }),
        trigger: "soul_tick",
      }),
    );
  }

  return {
    version,
    hash: rendered.hash,
    text: rendered.text,
    chars: rendered.chars,
    identity: segments.identity,
    anchor: segments.anchor,
    redline: segments.redline,
    self: segments.self,
    prompt: promptSegment,
    // 覆盖率自陈（a4r2 环2）：卡响应里的 chars 是卡面，不是注入量。调用方要判「有多少字真进了
    // 提示词」只能读这一项；缺了它，任何人都只能拿 chars 当注入量并高估一倍。
    coverage: segments.coverage,
    labels: projected,
    warnings: [...new Set(warnings)],
    sources: rendered.sources,
    blocks: rendered.blocks,
    schema: "13",
    dirty,
    seeded: projected.length > 0,
    meta: { nameSource },
  };
}

/** 判重的最短共有长度：短句（「手冲咖啡」这种）重合不算重复，那是同一个话题而不是同一句话。 */
export const LIFE_BEHAVIOR_OVERLAP_MIN_CHARS = 8;

/**
 * 归一化：去空白、去首尾标点、小写。只用于「这两处是不是同一句话」的字面比较，
 * 不参与渲染、不改库。
 */
export function normalizeForInjectionDedupe(text: string | null | undefined): string {
  return String(text ?? "")
    .replace(/\s+/gu, "")
    .replace(/^[\p{P}\p{S}]+/u, "")
    .replace(/[\p{P}\p{S}]+$/u, "")
    .toLowerCase();
}

/**
 * W5（ADR-0037）第二阶段（2026-12-07）：生活段的这条事实是不是 behavior 段已经印过的原话。
 *
 * 两段各自独立渲染时，同一句原话可能在「你最近是怎么做的」与「你最近在过的日子」各出现一次——
 * 同一批事实两个注入点，正是 W1/W5 反复禁止的污染；behavior 是原话本身（信息密度更高），
 * 所以留 behavior、丢 life。判据是「互为子串且共有长度 ≥ 8 字」：只共享几个字的两句
 * （「手冲咖啡」这种同话题不同句）不算重复，不误杀。
 */
export function lifeStatementDuplicatedByBehavior(
  statement: string | null | undefined,
  quotes: ReadonlyArray<string | null | undefined>,
): boolean {
  const life = normalizeForInjectionDedupe(statement);
  if (life === "") return false;
  for (const quote of quotes ?? []) {
    const text = normalizeForInjectionDedupe(quote);
    if (text === "") continue;
    const shorter = life.length <= text.length ? life : text;
    if (shorter.length < LIFE_BEHAVIOR_OVERLAP_MIN_CHARS) continue;
    if (life.includes(text) || text.includes(life)) return true;
  }
  return false;
}

/** 通道 B：心境一行 + 未完的事（≤3 条）+ 校准句（有数据才写），整体 ≤400 字符。 */
export async function assembleSoulTurn(opts: {
  store: SoulCardStorePort;
  tenant: CoreTenant;
  /** 观测时钟（缺省读真实时钟）：过期判据要用「此刻」，不能用行上的旧时间。 */
  now?: string;
  /**
   * 2026-11-27（用户 m01230「要每轮实时」）：实时性格节要读声明标签（profile.traits）才能把
   * 种子态与投影标签对齐；不给就只按库里的标签面板与六轴现值出，不编种子。
   */
  readAgentProfile?: (agentId: string) => Promise<AgentProfileLike | null>;
  /** W1（ADR-0033）：本轮原话（可选）。给了就把同话题的行为事实排前面；缺省空串仍按时间倒序。 */
  focusText?: string;
}): Promise<SoulTurnAssembly> {
  const { store, tenant } = opts;
  const row =
    typeof store.readSoulState === "function" ? await Promise.resolve(store.readSoulState(tenant)) : null;

  // A2 Round32 复核（攻击A3）：尾巴的心境曾只读 soul_state——那是 L1 rollup 写的「最后一轮读数」，
  // 不带任何时间项；同一响应里 state.mood 走 soul_mood_state + 半衰期衰减、文本走 soul_state，
  // 两条通道对同一心境给出两个答案（实测 0.199977 vs -0.3658）。这里改为同源：
  // 有慢心境行时用它的衰减值（与 turn-state-assembler.ts:194-211 同口径），没有行才回退 soul_state。
  const turnNow = typeof opts.now === "string" && opts.now !== "" ? opts.now : new Date().toISOString();
  let moodRow: { valence: number; arousal: number; half_life_hours: number; updated_at: string } | null = null;
  // W6（ADR-0038）：混合情绪的衰减半衰期与慢心境同源；没有 mood 行时用同一缺省 36。
  let moodHalfLifeHours = 36;
  if (typeof store.readSoulMoodState === "function") {
    try {
      moodRow = (await Promise.resolve(store.readSoulMoodState(tenant))) ?? null;
    } catch {
      // 读失败按「没有慢心境行」处理：回退 soul_state，不编造心境。
      moodRow = null;
    }
  }
  const baselineValence = Number(row?.baselineValence ?? 0);
  const baselineArousal = Number(row?.baselineArousal ?? 0.3);
  let curValence = Number(row?.valence ?? 0);
  let curArousal = Number(row?.arousal ?? 0.3);
  let curUpdatedAt = String(row?.updatedAt ?? new Date(0).toISOString());
  if (moodRow) {
    const halfLifeRaw = Number(moodRow.half_life_hours);
    const halfLife = Number.isFinite(halfLifeRaw) && halfLifeRaw > 0 ? halfLifeRaw : 36;
    moodHalfLifeHours = halfLife;
    const updatedMs = Date.parse(String(moodRow.updated_at ?? ""));
    const nowMs = Date.parse(turnNow);
    const dtHours = Number.isFinite(updatedMs) && Number.isFinite(nowMs) ? Math.max(0, (nowMs - updatedMs) / 3600000) : 0;
    if (dtHours > 6 * halfLife) {
      // 六个半衰期之后只留中性底色：旧心境不冒充「现在」。
      curValence = baselineValence;
      curArousal = baselineArousal;
    } else {
      const decay = Math.pow(2, -dtHours / halfLife);
      const mv = Number(moodRow.valence);
      const ma = Number(moodRow.arousal);
      curValence = baselineValence + ((Number.isFinite(mv) ? mv : baselineValence) - baselineValence) * decay;
      curArousal = baselineArousal + ((Number.isFinite(ma) ? ma : baselineArousal) - baselineArousal) * decay;
    }
    curUpdatedAt = String(moodRow.updated_at ?? curUpdatedAt);
  }

  // A2（2026-11-18 复核）：强度归零的情绪不再进尾巴，否则「正在消退」会永久挂在每轮注入里。
  // 强度直接用落库值（worker 落库时已按 now 衰减过），这里不再二次衰减；
  // at 只作读数时刻回执：取情绪自己的时刻，取不到才退回落库时刻。
  const at = String(row?.emotionAt ?? row?.updatedAt ?? "");
  // 2026-12-07（情绪年龄门）：强度门只回答「还听不听得见」，不回答「是不是此刻的原因」。
  // 实测：220 小时前记下、强度 0.9 的读数，过了 6×36=216h 仍被写成「因为「选中态」走向还不确定」，
  // 而同一份数据在 turn-state-assembler 里已被判 stale —— 同一份数据两个答案。
  // 年龄来源：优先情绪自己的时刻，缺失（不可解析）才用 mood 行的落库时刻；两者都不可解析
  // 按 live 处理（宁可算新鲜，不误杀）。半衰期取 mood 行已解析出的 moodHalfLifeHours（缺省 36），
  // 倍数与 turn-state-assembler 的 stale 读同一个导出常量（EMOTION_LIVE_HALF_LIVES）。
  const emotionAtMs = Date.parse(String(row?.emotionAt ?? ""));
  const moodUpdatedMs = Date.parse(String(moodRow?.updated_at ?? ""));
  const emotionAgeMs = Number.isFinite(emotionAtMs) ? emotionAtMs : moodUpdatedMs;
  const emotionNowMs = Date.parse(turnNow);
  const emotionAgeHours =
    Number.isFinite(emotionAgeMs) && Number.isFinite(emotionNowMs)
      ? Math.max(0, (emotionNowMs - emotionAgeMs) / 3600000)
      : 0;
  const emotionLive =
    Boolean(row?.emotionLabel) &&
    Number(row?.emotionIntensity ?? 0) > 0.01 &&
    emotionAgeHours <= EMOTION_LIVE_HALF_LIVES * moodHalfLifeHours;
  const mood: SoulMoodState = {
    valence: curValence,
    arousal: curArousal,
    baselineValence,
    baselineArousal,
    updatedAt: curUpdatedAt,
    sampleCount: Number(row?.sampleCount ?? 0),
    ...(emotionLive
      ? {
          emotion: {
            object: row?.emotionObject ?? "",
            label: String(row!.emotionLabel),
            intensity: Number(row?.emotionIntensity ?? 0),
            at,
          },
        }
      : {}),
  };
  // W6（ADR-0038）：blend 一直有读侧（renderMoodLine 的「A 里带着 B」）却没有写侧，
  // 那段分支在生产是死路（违 A3）。这里补上唯一数据来源：同一批在场读数里第二强的那条标签。
  // 只回答「还压着哪一条」，不写因果；读不到或不到门就不放这个键（不编造混合）。
  if (emotionLive && typeof store.listSoulEmotions === "function") {
    try {
      const blendRows = (await Promise.resolve(store.listSoulEmotions(tenant, { limit: 8 }))) ?? [];
      const readings: EmotionEvent[] = [];
      for (const r of blendRows) {
        const label = String((r as { label?: unknown }).label ?? "").trim();
        const atRaw = String((r as { appraisedAt?: unknown; at?: unknown }).appraisedAt ?? (r as { at?: unknown }).at ?? "");
        if (label === "" || !Number.isFinite(Date.parse(atRaw))) continue;
        const valence = Number((r as { valence?: unknown }).valence ?? 0);
        if (!Number.isFinite(valence)) continue;
        readings.push({
          id: String((r as { episodeId?: unknown }).episodeId ?? ""),
          at: atRaw,
          object: String((r as { object?: unknown }).object ?? ""),
          label,
          valence,
          arousal: Number((r as { arousal?: unknown }).arousal ?? 0),
          intensity: Math.abs(valence),
          halfLifeHours: moodHalfLifeHours,
        });
      }
      const blend = pickMoodBlend({ primaryLabel: String(row?.emotionLabel ?? ""), readings, now: turnNow });
      if (blend !== undefined) mood.blend = blend;
    } catch {
      // 读不到第二条在场情绪就只报一条：宁可少说，不编造「带着」。
    }
  }
  const moodLine = renderMoodLine(mood);

  // 2026-12-07：未完的事不再「取前三条就念」——一条永不关闭的承诺会长期占着尾三位，
  // 把新出现的未完事挤出去。读多几行（×4）是为了有料可筛：活跃窗内的按原顺序取至多
  // OPEN_LOOPS_MAX 条；超窗的只在「本轮原话与它共享至少一个中文二字词」时补 1 条到末尾。
  // 判据要一个观测时刻：用 opts.now（POST /v3/soul/turn 由路由传进来）。没有观测时刻就判不了
  // 「距今几天」，判不了就不判——退回旧口径（原顺序前 N 条），宁可多提，不误杀也不编。
  // fail-open：读库或字段异常退回旧口径，不把整条尾巴打掉；只有宽读、窄读两次都失败（库整个
  // 读不到，不是时效问题）才照旧抛给上游——那是既有语义，observation 靠它记 turn-error。
  const observeNow = typeof opts.now === "string" ? opts.now : "";
  let openLoops: string[] = [];
  try {
    const promiseRows =
      typeof store.listSoulPromises === "function"
        ? ((await Promise.resolve(
            store.listSoulPromises(tenant, { status: "open", limit: OPEN_LOOPS_MAX * OPEN_LOOP_SCAN_FACTOR }),
          )) ?? [])
        : [];
    openLoops = selectOpenLoops(promiseRows, {
      now: observeNow,
      focusText: opts.focusText ?? "",
      max: OPEN_LOOPS_MAX,
      activeDays: OPEN_LOOP_ACTIVE_DAYS,
    });
  } catch (err) {
    try {
      const legacyRows =
        typeof store.listSoulPromises === "function"
          ? ((await Promise.resolve(store.listSoulPromises(tenant, { status: "open", limit: OPEN_LOOPS_MAX }))) ?? [])
          : [];
      openLoops = plainOpenLoops(legacyRows, OPEN_LOOPS_MAX);
    } catch {
      // 宽读、窄读都失败 = 库整个读不到，这不是时效判断的锅，维持旧语义：抛给上游。
      throw err;
    }
  }

  // ADR-0043：到期的事先念。soul_goals.due_at 一直有列没人读，注入面缺的正是「该发生了」。
  // 只给数据与时点：行形「- MM-DD 到期：<title>」，不写「已逾期/失信」这类判词（与 open-loop.ts 同一口径）。
  // desire 不参与（它的 due_at 恒 null）；读不到就当没有，不影响其它段。
  if (typeof store.listSoulGoals === "function" && observeNow !== "") {
    try {
      // 2026-12-08（评测台抓到的真缺陷）：到期未做的 plan 会被 tick 降成 blocked「欠着」
      // （goals.ts 时间段：active + 过期 → blocked，reason 带 GOAL_OVERDUE_REASON_PREFIX）。
      // 只读 active 的话，这行在第一次 tick 之后就再也不出现——正好漏掉它唯一该出现的时候。
      // 所以两档一起读：到期与否由 due_at 判，状态只决定它是不是还挂在账上。
      const readByStatus = async (status: "active" | "blocked"): Promise<SoulGoalRow[]> =>
        ((await Promise.resolve(
          store.listSoulGoals!(tenant, { status, dueBefore: observeNow, limit: DUE_LINES_MAX * 3 }),
        )) ?? []) as SoulGoalRow[];
      const dueRows = [...(await readByStatus("active")), ...(await readByStatus("blocked"))];
      const dueLines = dueOpenLoopLines(dueRows, observeNow);
      // ADR-0048：还没到、但快到了的事，提前一句。同一张表同一条读面，只把时间窗往前推 24 小时。
      // 到期行在前、提前行在后：已到点的事更急；两者都由 due_at 判，不写判词。
      const soonMs = Date.parse(observeNow) + DUE_SOON_WINDOW_HOURS * 3600000;
      const soonBefore = Number.isFinite(soonMs) ? new Date(soonMs).toISOString() : observeNow;
      const soonRows =
        ((await Promise.resolve(
          store.listSoulGoals!(tenant, { status: "active", dueBefore: soonBefore, limit: DUE_SOON_MAX_LINES * 3 }),
        )) ?? []) as SoulGoalRow[];
      const dueSoon = dueSoonLines(soonRows, { now: observeNow, limit: DUE_SOON_MAX_LINES });
      const urgent = [...dueLines, ...dueSoon];
      // 到期/提前行排在最前：它们比活跃窗内的旧事更急；超出上限的部分交给 turn-state 的 slice。
      if (urgent.length > 0) openLoops = [...urgent, ...openLoops].slice(0, OPEN_LOOPS_MAX);
    } catch {
      // 读不到目标就当这轮没有到期的事。
    }
  }

  const calibrationRows =
    typeof store.listSoulCalibration === "function"
      ? ((await Promise.resolve(store.listSoulCalibration(tenant, { limit: 5000 }))) ?? [])
      : [];

  // 判据 2 前半句（A2 Round：2026-11-23）：「每轮不同且与前几轮相关」。
  // 生产实测连续 4 次 GET /v3/soul/turn 文本逐字相同（hash b3efe8751f65eb35），因为
  // renderMoodLine 全是确定性映射、一个跨轮项都没有。方向只从账本读（soul_state 每租户一行，
  // 读不出「前几轮」），读失败就当没有——不编趋势。
  let trendLine = "";
  if (typeof store.listSoulMoodEvents === "function") {
    try {
      const moodEvents =
        (await Promise.resolve(store.listSoulMoodEvents(tenant, { limit: 12, kind: "appraisal" }))) ?? [];
      // 存储行是 snake_case（delta_valence），趋势层只认 camelCase 最小三元组：
      // 在这里换一次，不让 mood-trend 依赖 store 的完整行类型（便于单测直接造事件）。
      // DD4 同因：读了 12 行却按缺省 8 行判，尾巴与卡两侧一起说不出方向。窗口读多少就判多少。
      trendLine =
        moodTrendFromEvents(
          moodEvents.map((row) => ({
            at: String(row.at ?? ""),
            kind: String(row.kind ?? ""),
            deltaValence: Number(row.delta_valence ?? 0),
            label: row.label ?? null,
          })),
          { maxEvents: 12 },
        ).line ?? "";
    } catch {
      trendLine = "";
    }
  }

  // W1（ADR-0033）：第四段（她的性格）从「六轴数值 + 综合结论」改成「带时刻的行为事实」。
  // 注入面只给数据与时点，结论由模型自己下（用户 m01467）。素材只取 soul_episodes：
  // 她自己的原话（agentStanceFull/agentStance）+ 时刻 + 场合，近 14 天、最多 6 条、整节 ≤600 字。
  // 读失败按「没有」处理——这一节是锦上添花，不能让一次 SQLite 抖动把整条注入打掉（与 tail 其余部分同为 fail-open）。
  // W5（ADR-0037）：生活四栏从稳定段搬到每轮，按本轮话题取一条。稳定段那份同时删掉——
  // 同一批事实印两遍，模板句会盖过原话（W1/ADR-0033 同款理由）。
  let sections: { behavior?: string; life?: string } | undefined;
  try {
    let behaviorEpisodes: SoulEpisode[] = [];
    if (typeof store.listSoulEpisodes === "function") {
      try {
        behaviorEpisodes =
          ((await Promise.resolve(store.listSoulEpisodes(tenant, { limit: 60 }))) ?? []) as SoulEpisode[];
      } catch {
        behaviorEpisodes = [];
      }
    }
    // 情绪一致性（ADR-0050）：把此刻的 valence 传进排序，同向的记忆先浮上来。
    const rows = selectBehaviorRows(behaviorEpisodes, {
      now: turnNow,
      focusText: opts.focusText ?? "",
      moodValence: curValence,
    });
    const behaviorText = renderSoulLiveBehavior({ rows });
    // 生活段单独 fail-open：SQLite 抖一下不该把已经算好的行为段一起打掉。
    let lifeText = "";
    try {
      const lifeRows =
        typeof store.listSoulAgentLife === "function"
          ? (((await Promise.resolve(store.listSoulAgentLife(tenant, { status: "active", limit: 60 }))) ??
              []) as SoulAgentLifeRow[])
          : [];
      const lifeNote = selectLifeNote(lifeRows, { focusText: opts.focusText ?? "" });
      // W5（ADR-0037）第二阶段（2026-12-07）：behavior 段已经印过同一句原话时，life 段不再重复。
      // behavior 是原话本身（信息密度更高），life 是模板句包着的同一条事实；两处都印
      // 等于让模板句盖住原话。只影响这一段渲染，不动库、不动 life-note.ts 的话题门；
      // 全被去重掉就是空串，空节不占位（不写空标题）。
      const duplicatedByBehavior =
        lifeNote !== null &&
        lifeStatementDuplicatedByBehavior(
          lifeNote.statement,
          rows.map((behaviorRow) => behaviorRow.quote),
        );
      lifeText = duplicatedByBehavior ? "" : renderLifeSection(lifeNote);
    } catch {
      lifeText = "";
    }
    const next: { behavior?: string; life?: string } = {};
    if (behaviorText !== "") next.behavior = behaviorText;
    if (lifeText !== "") next.life = lifeText;
    // 空节不占位：没有事实就当这一节不存在，别让插件侧拿到一个空字符串去拼空行。
    sections = next.behavior === undefined && next.life === undefined ? undefined : next;
  } catch {
    sections = undefined;
  }
  // 在往哪儿使劲（ADR-0041）：desire 层一直没有消费者，方向只在库里躺着。
  // 单独 fail-open：读不到目标就当这轮没有方向，不影响心境/未完的事/行为段。
  let intentLine = "";
  try {
    const goalRows =
      typeof store.listSoulGoals === "function"
        ? (((await Promise.resolve(store.listSoulGoals(tenant, { limit: 60 }))) ?? []) as SoulGoalRow[])
        : [];
    intentLine = intentTurnLine(goalRows, { now: turnNow });
  } catch {
    intentLine = "";
  }
  // 回顾（ADR-0052）：改口（ADR-0046）/ 重复（ADR-0049）/ 被说服（ADR-0051）三条各自决定「什么算数」，
  // 这里只回答「同时有几条都算数时念哪一条」——一轮摊开三种旧事叫背诵，不叫回想。
  // 三条腿共用同一次事件读：分开读会在不同的事件快照上判同一批数据（并发写时会自相矛盾）。
  // 仲裁要求与本轮话题至少共享一个二字词；不沾就不念（不看话题就念旧事不叫回想）。单独 fail-open。
  let recallLine = "";
  try {
    const episodeRows =
      typeof store.listSoulEpisodes === "function"
        ? (((await Promise.resolve(store.listSoulEpisodes(tenant, { limit: 400 }))) ?? []) as SoulEpisode[])
        : [];
    const candidates = [
      // 每条腿多取几条候选（RECALL_CANDIDATES），真正念几条由仲裁定（RECALL_MAX_LINES=1）：
      // 选择器自己的 limit 是「最多念几条」，在仲裁之前截断，话题最贴的那条可能根本进不了候选——
      // 两条同为 3 次重复时，新近的那条会把话题对得上的那条挤掉（语料级实测）。
      ...selectStanceShifts(episodeRows, { now: turnNow, limit: RECALL_CANDIDATES }).map((shift) => ({
        kind: "stance" as const,
        object: shift.object,
        at: shift.atB,
        line: renderStanceLine(shift),
      })),
      ...selectRecurrences(episodeRows, { now: turnNow, limit: RECALL_CANDIDATES }).map((row) => ({
        kind: "recurrence" as const,
        object: row.object,
        at: row.lastAt,
        line: renderRecurrenceLine(row),
      })),
      ...selectPersuasion(episodeRows, { now: turnNow, limit: RECALL_CANDIDATES }).map((shift) => ({
        kind: "persuasion" as const,
        object: shift.object,
        at: shift.acceptAt,
        line: renderPersuasionLine(shift),
      })),
      ...selectMissedAnswers(episodeRows, { now: turnNow }).map((row) => ({
        kind: "missed" as const,
        object: row.question,
        at: row.at,
        line: renderMissedAnswerLine(row),
      })),
    ];
    recallLine = arbitrateRecall(candidates, { focusText: opts.focusText ?? "", now: turnNow });
  } catch {
    recallLine = "";
  }
  return {
    ...renderSoulTurnState({ moodLine, openLoops, calibration: calibrationRows, trendLine, intentLine, recallLine }),
    ...(sections === undefined ? {} : { sections }),
  };
}

/** 供观测日志/接口复述的卡标识（判据 14：注入端能报出用了哪版）。 */
export function describeCard(card: SoulCardAssembly): { version: number; hash: string; chars: number; schema: string } {
  return { version: card.version, hash: card.hash, chars: card.chars, schema: card.schema ?? CARD_V13_SCHEMA_VERSION };
}

/**
 * A4r4 缺陷 C（2026-11-23）：同一 person 的同一 profileField 并行两行时，卡片选哪条是偶然的。
 * 生产实测：focus 同刻两条并存（「近况：…FAIL…」与另一条），role 两条同 updatedAt=2026-11-21T18:26Z
 * 且都未过期；cardLinesFromItems 的排序是同分退化成「最近更新相等」，nearDuplicateText 又放行
 * 语义冲突但字面不同的行 —— 于是「卡面上这一栏写哪句」由传入顺序决定。
 * 档案字段的语义是「一栏一个现行值」，所以进卡前按 (person_key, profileField) 收敛：
 * 先比 updatedAt，再比 validFrom，最后比 itemId（字典序，确定性，不靠传入顺序）。
 * 被收敛掉的行不删库（库里留着做审计与复活），只在本轮渲染里出局，并以
 * profile_field_conflict:<field> 进 warnings，让调用方看得出「这一栏库里有冲突」。
 */
export function dedupeProfileFields(items: ReadonlyArray<PersonaItem>): {
  items: PersonaItem[];
  conflicts: string[];
} {
  const best = new Map<string, PersonaItem>();
  const conflicts = new Set<string>();
  const out: PersonaItem[] = [];
  for (const it of items) {
    const meta = it.meta as { source?: unknown; profileField?: unknown } | undefined;
    const field = meta?.profileField;
    // 非档案行（事件史/漂移长出的 human 行）没有 profileField，不参与收敛，原样保留。
    if (!isPersonProfileField(field)) {
      out.push(it);
      continue;
    }
    const key = personKeyOfItem(it) + "\u0000" + field;
    const cur = best.get(key);
    if (cur === undefined) {
      best.set(key, it);
      out.push(it);
      continue;
    }
    conflicts.add(field);
    const better =
      it.updatedAt > cur.updatedAt ||
      (it.updatedAt === cur.updatedAt && (it.validFrom ?? "") > (cur.validFrom ?? "")) ||
      (it.updatedAt === cur.updatedAt &&
        (it.validFrom ?? "") === (cur.validFrom ?? "") &&
        it.itemId < cur.itemId);
    if (!better) continue;
    const at = out.indexOf(cur);
    if (at >= 0) out[at] = it;
    best.set(key, it);
  }
  return { items: out, conflicts: Array.from(conflicts).sort() };
}

/**
 * P2-A：按「层 + 谓词」筛 PersonaItem，纯函数、不改输入。
 * 只管两件事——层匹配与 predicate；state/去重/排序/截断仍由 cardLinesFromItems 判，
 * 两处口径不重复，所以这里不会出现「过滤了状态却又在上游没过滤」的分叉。
 */
export function filterPersonaItems(
  items: ReadonlyArray<PersonaItem>,
  layers: ReadonlyArray<SoulLayer>,
  predicate: (item: PersonaItem) => boolean,
): PersonaItem[] {
  const wanted = new Set<string>(layers);
  return items.filter((it) => wanted.has(it.layer) && predicate(it));
}

/**
 * 从 meta.person.key 读 person_key。读不到（阶段 1 之前的旧行、meta 缺失、形状不对）
 * 一律当 `""`。`""` 只表示「无主」，**不再表示恒在场的全局共性行**：
 * 按人过滤时它会被丢弃（见 buildCardInput 的 personFilter）。
 */
function personKeyOfItem(item: PersonaItem): string {
  const person = item.meta?.["person"];
  if (typeof person !== "object" || person === null) return "";
  const key = (person as Record<string, unknown>)["key"];
  return typeof key === "string" ? key : "";
}


/**
 * P2：结构化关系 → 卡行。只在按人过滤时用（persons 已给）。
 *
 * 三条判据：
 *  1. 只渲染「现在成立」的边：valid_to 为空且 status=active；ended/disputed 不进卡。
 *  2. 主体必须是本次在场的人（subjKey ∈ persons）；别人的关系一条都不出现。
 *  3. 名字只认 soul_person 的 displayName：obj_key 为空或解析不到就省略该行并给
 *     person_unresolved warning，绝不回退 obj_name（那是模型随手写的称呼，不是主键身份）。
 */
export interface StructuredRelationshipArgs {
  relations: ReadonlyArray<
    Pick<
      SoulPersonRelationRow,
      "relId" | "subjKey" | "pred" | "objKey" | "objName" | "validTo" | "direction" | "eventId"
    > & {
      status?: string;
    }
  >;
  personNames: ReadonlyMap<string, string> | Record<string, string>;
  persons: ReadonlyArray<string>;
}

export const RELATIONSHIP_MAX_LINES = 10;

function nameOfKey(names: StructuredRelationshipArgs["personNames"], key: string): string {
  if (names instanceof Map) return String(names.get(key) ?? "").trim();
  const v = (names as Record<string, string>)[key];
  return typeof v === "string" ? v.trim() : "";
}

/** 关系事实单行：正文 + 产生这条边的 soul_event id（证据回指用，不进正文）。 */
export interface StructuredRelationshipFact {
  text: string;
  evidenceIds: string[];
}

export function buildStructuredRelationshipFacts(args: StructuredRelationshipArgs): {
  facts: StructuredRelationshipFact[];
  warnings: string[];
} {
  const facts: StructuredRelationshipFact[] = [];
  const warnings: string[] = [];
  const persons = new Set(args.persons.filter((p) => typeof p === "string" && p !== ""));
  if (persons.size === 0) return { facts, warnings };
  const seen = new Set<string>();
  for (const rel of args.relations ?? []) {
    if (!persons.has(rel.subjKey)) continue;
    if (rel.validTo !== null && rel.validTo !== undefined && rel.validTo !== "") continue;
    if ((rel.status ?? "active") !== "active") continue;
    const pred = String(rel.pred ?? "").replace(/\s+/gu, " ").trim();
    if (pred === "") continue;
    // 缺陷 a（2026-11-24）：谓词说的是宠物/植物，宾语就不是人。库里已有的脏边
    //（生产实测 `你与团子：曾养的猫`）不删数据，只在渲染口挡住——写侧已在
    // profile.ts 的校验与 profile-distiller 的 resolveRelationObjects 两处拦住新建。
    if (relationObjectIsNonPerson(pred)) {
      warnings.push("obj_not_person:" + String(rel.relId ?? ""));
      continue;
    }
    const objKey = String(rel.objKey ?? "").trim();
    // 没有 person_key 的边只存在于旧数据/未回填；卡上不猜对象是谁。
    if (objKey === "") {
      warnings.push("person_unresolved:" + String(rel.relId ?? ""));
      continue;
    }
    const name = nameOfKey(args.personNames, objKey);
    if (name === "") {
      warnings.push("person_unresolved:" + objKey);
      continue;
    }
    const text = "你与" + name + "：" + pred + (rel.direction === "mutual" ? "（彼此）" : "");
    if (seen.has(text)) continue;
    seen.add(text);
    const evidenceIds = rel.eventId ? [rel.eventId] : [];
    facts.push({ text, evidenceIds });
    if (facts.length >= RELATIONSHIP_MAX_LINES) break;
  }
  return { facts, warnings };
}

export function buildStructuredRelationshipLines(args: StructuredRelationshipArgs): {
  lines: string[];
  warnings: string[];
} {
  const { facts, warnings } = buildStructuredRelationshipFacts(args);
  return { lines: facts.map((fact) => fact.text), warnings };
}
/**
 * P2：按人过滤时读结构化关系边（soul_person_relation）并转成卡行；不按人过滤时不读表。
 * 名字只认 soul_person.displayName（merge 墓碑过滤）；解析不到的行由 buildStructuredRelationshipLines
 * 省略并给 person_unresolved warning（fail-closed）。
 */
export async function readStructuredRelationship(
  store: SoulCardStorePort,
  tenant: CoreTenant,
  persons: string[] | undefined,
): Promise<{ lines: string[]; warnings: string[] } | undefined> {
  if (persons === undefined) return undefined;
  const relations =
    typeof store.listSoulPersonRelations === "function"
      ? ((await Promise.resolve(store.listSoulPersonRelations(tenant))) ?? [])
      : [];
  const people =
    typeof store.listSoulPersons === "function"
      ? ((await Promise.resolve(store.listSoulPersons(tenant))) ?? [])
      : [];
  const names = new Map(people.filter((p) => !p.mergedInto).map((p) => [p.personKey, p.displayName ?? ""] as const));
  return buildStructuredRelationshipLines({ relations, personNames: names, persons });
}

/** JSON 字符串数组列 → 去空、限三：卡的证据列只要「能回指的前几条」。 */
function parseIdList(json: unknown): string[] {
  if (typeof json !== "string" || json.trim() === "") return [];
  try {
    const arr = JSON.parse(json) as unknown;
    if (!Array.isArray(arr)) return [];
    return arr.filter((x): x is string => typeof x === "string" && x !== "").slice(0, 3);
  } catch {
    return [];
  }
}

function parseStringList(json: unknown): string[] {
  if (typeof json !== "string" || json.trim() === "") return [];
  try {
    const arr = JSON.parse(json) as unknown;
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((x): x is string => typeof x === "string")
      .map((x) => x.replace(/\s+/gu, " ").trim())
      .filter((x) => x !== "");
  } catch {
    return [];
  }
}

/**
 * 阶段 2：一次读齐「我们」要的结构化数据——现行关系边 + 四轴状态。
 * 名字只认 soul_person.displayName；关系边解析不到对象就省略并给 person_unresolved，
 * 状态行没有名字也省略（不回退展示名/obj_name）。persons 未给时返回 null（旧路径）。
 */
export async function readStructuredCardFacts(
  store: SoulCardStorePort,
  tenant: CoreTenant,
  persons: string[] | undefined,
): Promise<{ relations: StructuredRelationshipFact[]; personStates: CardV13PersonState[]; warnings: string[] } | null> {
  if (persons === undefined) return null;
  const relations =
    typeof store.listSoulPersonRelations === "function"
      ? ((await Promise.resolve(store.listSoulPersonRelations(tenant))) ?? [])
      : [];
  const people =
    typeof store.listSoulPersons === "function"
      ? ((await Promise.resolve(store.listSoulPersons(tenant))) ?? [])
      : [];
  const names = new Map(people.filter((p) => !p.mergedInto).map((p) => [p.personKey, p.displayName ?? ""] as const));
  const built = buildStructuredRelationshipFacts({ relations, personNames: names, persons });
  const rows =
    typeof store.listSoulPersonStates === "function"
      ? ((await Promise.resolve(store.listSoulPersonStates(tenant))) ?? [])
      : [];
  const wanted = new Set(persons);
  const personStates: CardV13PersonState[] = rows
    .filter((row) => wanted.has(row.person_key))
    .slice(0, 8)
    .map((row) => ({
      personKey: row.person_key,
      name: names.get(row.person_key) ?? "",
      trust: Number(row.trust ?? 0.5),
      affinity: Number(row.affinity ?? 0.5),
      respect: Number(row.respect ?? 0.5),
      obligation: Number(row.obligation ?? 0.5),
      evidenceIds: parseIdList(row.evidence_event_ids_json),
      // ADR-0040：对方模型原文透传，渲染层只挑「数字 + 时刻 + 逐字引文」齐全的行。
      modelJson: typeof row.model_json === "string" ? row.model_json : "{}",
    }));
  return { relations: built.facts, personStates, warnings: built.warnings };
}

/**
 * P7（2026-11-26，用户 m04005 问题 2）：把「对面这个人」拼成【关于对面】的素材。
 *
 * 原来这一节由插件拿「长期记忆 · 场景索引（L2）」顶上去——L2 自带二级标题，
 * 于是提示词里出现一个空的「## 【关于对面】」下面挂着场景索引。真正讲人的数据
 * （soul_person 的展示名 / soul_person_relation 的关系原话 / soul_person_state 的
 * 连续关系 / human 层 8 条档案字段）一直都在库里，从来没接到这一节。
 *
 * 行序：连续关系状态（怎么相处）→ 现行关系边（谁是他）→ 档案字段（他是个什么人）。
 * 只有展示名解析得到才出这一节：名字是「这是谁」的唯一凭据，编不出名字就不该印人。
 */
export async function readCounterpartFacts(
  store: SoulCardStorePort,
  tenant: CoreTenant,
  persons: string[] | undefined,
  structured: { relations: StructuredRelationshipFact[]; personStates: CardV13PersonState[]; warnings: string[] } | null,
): Promise<SoulPromptCounterpart | null> {
  if (persons === undefined || persons.length === 0) return null;
  const people =
    typeof store.listSoulPersons === "function" ? ((await Promise.resolve(store.listSoulPersons(tenant))) ?? []) : [];
  const names = new Map(
    people.filter((p) => !p.mergedInto).map((p) => [p.personKey, String(p.displayName ?? "").trim()] as const),
  );
  // 主视角取第一个解析得到名字的人；其余在场的人名字也印出来，免得「对面有两个人」被读成一个。
  const named = persons.map((key) => ({ key, name: names.get(key) ?? "" })).filter((p) => p.name !== "");
  if (named.length === 0) return null;
  const primary = named[0]!.name;

  const lines: string[] = [];
  const own = (structured?.personStates ?? []).filter((s) => s.personKey === persons[0]);
  for (const state of own) {
    const stateWarnings: string[] = [];
    for (const row of personStateLines(state, stateWarnings)) {
      const text = row.text.trim();
      if (text !== "") lines.push(text);
    }
  }
  for (const fact of structured?.relations ?? []) {
    const text = fact.text.trim();
    if (text !== "") lines.push(text);
  }
  const fields = await readPersonProfileLines(store, tenant, persons);
  lines.push(...fields);

  // ADR-0040：对方模型（窗口内可数事实）放在这一节的末块——同一批事实只此一个注入点。
  // 只渲染同时带数字、时刻、逐字原话的行；覆盖日不足时渲染层返回空数组，
  // 这里就整块不写（不占位、不写「还不了解他」这类话）。
  for (const state of own) {
    lines.push(...renderMetaPerceptionLines(state.modelJson ?? ""));
  }

  const others = named.slice(1).map((p) => p.name);
  if (others.length > 0) lines.unshift(`这会儿还有 ${others.join("、")} 在场。`);
  const seen = new Set<string>();
  const unique = lines.filter((line) => {
    if (line === "" || seen.has(line)) return false;
    seen.add(line);
    return true;
  });
  return unique.length === 0 ? { name: primary, lines: [] } : { name: primary, lines: unique };
}

/**
 * human 层的档案字段（soul_persona layer='human'，meta.source='person-profile'）。
 *
 * 与 /v3/soul/persons 同一把尺子：只认未退场、未过期、字段名合法的行；
 * 字段顺序按 PERSON_PROFILE_FIELD_ORDER（称呼→身份→说话方式→…），不按入库时间——
 * 按时间排会读成流水账，按字段排才像在讲一个人。
 */
async function readPersonProfileLines(
  store: SoulCardStorePort,
  tenant: CoreTenant,
  persons: string[],
): Promise<string[]> {
  if (typeof store.listSoulPersona !== "function") return [];
  const items = (await Promise.resolve(store.listSoulPersona(tenant))) ?? [];
  const wanted = new Set(persons);
  const nowIso = new Date().toISOString();
  const byField = new Map<string, string>();
  for (const item of items) {
    if (item.layer !== "human") continue;
    if (typeof item.validTo === "string" && item.validTo.trim() !== "") continue;
    const meta = item.meta ?? {};
    if (meta.source !== PROFILE_SOURCE) continue;
    const field = meta.profileField;
    if (!isPersonProfileField(field)) continue;
    const key = typeof meta.person === "object" && meta.person !== null ? String((meta.person as { key?: unknown }).key ?? "") : "";
    if (key === "" || !wanted.has(key)) continue;
    if (byField.has(key + "\u0000" + field)) continue;
    const evidenceAt = String(item.lastEvidenceAt ?? item.updatedAt ?? "");
    if (isProfileFieldStale({ field, evidenceAt, nowIso })) continue;
    const text = stripProfileLabel(field, normalizeWhitespace(String(item.text ?? "")));
    if (text === "") continue;
    // 只会有一个 key 命中（对面就是一个人）；多人时按传入顺序先到先得。
    byField.set(key + "\u0000" + field, normalizeWhitespace(`${PERSON_PROFILE_FIELDS[field].label}：${text}`));
  }
  const out: string[] = [];
  for (const key of persons) {
    for (const field of PERSON_PROFILE_FIELD_ORDER) {
      const text = byField.get(key + "\u0000" + field);
      if (text !== undefined) out.push(text);
    }
  }
  return out;
}

