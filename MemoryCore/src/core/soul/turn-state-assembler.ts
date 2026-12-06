/**
 * 通道 B 之外：§6 运行时状态装配器（issue #180）。
 *
 * 为什么要单独一层：LLM 没有内部人格权重，实时影响只走「它看到什么」这条通道。
 * renderSoulTurnState 只负责 400 字尾巴；这里产出独立的动态段（mood/关系/目标/
 * 边界/优先级 + 离散 flags），由插件用独立字段注入，不塞进稳定卡、也不改旧的 text。
 * 全程只读，任一读失败用基线并标 absent，不让一次 SQLite 失败阻塞会话。
 */

import { behaviorFromMood, RECONNECT_AFTER_HOURS, WITHDRAW_ENTER_DEVIATION } from "./emotion-behavior.js";

/** 心境结论分档（与 renderMoodLine 的 0.10 / 0.25 / 0.45 阈值同口径）：由 (valence - baseline) 派生。 */
const MOOD_LABEL_NEUTRAL = ["平静", "平稳", "中性", "淡定"];
const MOOD_LABEL_NEGATIVE = ["不安", "沉", "低落", "焦虑", "沮丧", "烦", "怒", "失望", "疲惫", "委屈", "难过", "紧张", "担心", "孤独", "后悔", "内疚", "慌", "挫败", "无助", "迷茫", "泄气", "倦",
  // P3（2026-11-23）补齐：这两张表是 reconcileMoodLabel 的「同向」判据，
  // 词表漏一个标签，落库的那个名字就会被丢掉换成档位词——
  // 实测「害羞」被换成「偏沉」，于是行为层拿不到「被夸先嘴硬」，整条链断在查表上。
  // 这里按 emotion.ts 的 EMOTION_TEMPLATES 与 moodLabelForDeviation 的派生档位逐一补全。
  "失落", "害羞", "尴尬", "愧疚", "悬着", "恼火", "烦躁", "无奈", "着急", "同情"];
const MOOD_LABEL_POSITIVE = ["积极", "暖", "高兴", "愉悦", "兴奋", "满足", "期待", "轻快", "开心", "希望", "自信", "感动", "好奇", "踏实", "释然", "欣慰", "安心", "轻松", "惊喜", "感激",
  // 同上：派生档「高涨」不在这张表里时，deviation ≥ 0.45 会被判成「平静」——
  // 那是本文件自己产的档位词，认不出来就是自相矛盾。自豪/笃定/振奋同理。
  "自豪", "笃定", "振奋", "高涨"];

/** 偏离 → 档位标签（对称六档）。 */
export function moodLabelForDeviation(deviation: number): string {
  const d = Number.isFinite(deviation) ? deviation : 0;
  if (d <= -0.45) return "低落";
  if (d <= -0.25) return "偏沉";
  if (d <= -0.10) return "略沉";
  if (d >= 0.45) return "高涨";
  if (d >= 0.25) return "偏暖";
  if (d >= 0.10) return "略暖";
  return "平静";
}

/**
 * 语气温度门（判据2 / A2 复核 2026-11-22）：读「相对基线的偏离」，不读绝对 valence。
 *
 * 为什么换：soul_state.valence 的常态就是在基线附近小幅度摆动（生产 9 行里多在 ±0.2 内），
 * 原来那道 |valence| > 0.3 的门几乎只在场外才响——生产 102 条 turn-append 实测
 * tone 分布 warm 56 / neutral 39 / terse 4，terse 几乎不出现，语气等于一根固定的暖线。
 * 偏离 (valence - baseline) 才是「这次真的变了」的那部分，也不受个人底色影响。
 * 取 0.10：与 moodLabelForDeviation 的「略暖 / 略沉」同一档，让文字分档与 flag 分档一致。
 */
const TURN_STATE_TONE_DEVIATION = 0.1;

function moodLabelPolarity(label: string): -1 | 0 | 1 {
  const text = label.trim();
  if (text === "") return 0;
  for (const token of MOOD_LABEL_NEGATIVE) if (text.includes(token)) return -1;
  for (const token of MOOD_LABEL_POSITIVE) if (text.includes(token)) return 1;
  return 0;
}

/**
 * 复核落库 label 与「衰减后偏离」是否同向（A2-攻击A3 / 判据2）。
 *
 * 为什么要复核：soul_mood_state.label 是上一次 appraisal 落下的名字，之后心境按半衰期
 * 收敛回基线。衰减到中性甚至反向之后，旧名字就与 (valence - baseline) 打架——生产实测
 * dv=-0.19 时尾巴说「略偏沉」，而同一条响应里的 state.mood.label 还是「平静」。
 * 规则：中性档一律「平静」；名与偏离同向 → 保留原名（保留信息量）；反向或中性词 → 用派生档位。
 */
export function reconcileMoodLabel(stored: string | undefined, deviation: number): string {
  const derived = moodLabelForDeviation(deviation);
  const needed = moodLabelPolarity(derived);
  if (needed === 0) return "平静";
  const text = (stored ?? "").trim();
  if (text === "") return derived;
  if (MOOD_LABEL_NEUTRAL.some((token) => text.includes(token))) return derived;
  // 方向判不出来的词（词表外的新标签，如「释然」早期不在表里）不能默认保留：
  // 保留就等于让「名」和「偏离」可能反向，正是 A2-攻击A3 的复现路径。只有同向才保留。
  return moodLabelPolarity(text) === needed ? text : derived;
}

const NL = String.fromCharCode(10);

type MaybePromise<T> = T | Promise<T>;

interface TurnStateStateRow {
  valence?: number;
  arousal?: number;
  baselineValence?: number;
  baselineArousal?: number;
  sampleCount?: number;
  updatedAt?: string;
  emotionLabel?: string;
}
interface TurnStateMoodRow {
  valence?: number;
  arousal?: number;
  intensity?: number;
  half_life_hours?: number;
  cause_event_ids_json?: string;
  updated_at?: string;
  label?: string;
}
interface TurnStateGoalRow {
  goal_id?: string;
  title?: string;
  status?: string;
  priority?: number;
  due_at?: string;
  blocked_reason?: string;
  source_event_id?: string;
  blocked_event_id?: string;
  valid_to?: string | null;
}
interface TurnStateRelationRow {
  relId?: string;
  subjKey?: string;
  pred?: string;
  objKey?: string;
  objName?: string;
  validTo?: string | null;
  direction?: string;
  eventId?: string;
  status?: string;
}
interface TurnStatePerson {
  personKey?: string;
  displayName?: string;
  mergedInto?: string | null;
}
/** soul_person_state 的一行（只读 last_interaction_at，用来判「他多久没说话了」）。 */
interface TurnStatePersonStateRow {
  person_key?: string;
  last_interaction_at?: string | null;
}
/** soul_mood_events 的一行（只读 delta_valence，用来判「之前有没有沉下去过」）。 */
interface TurnStateMoodEventRow {
  at?: string;
  label?: string | null;
  delta_valence?: number;
}
interface TurnStateWorkingRow {
  current_focus?: string;
  current_goal_id?: string;
  open_questions_json?: string;
  /** 锚是什么时候写的——「在做」必须能对上时间，否则就是拿旧事说现状。 */
  updated_at?: string;
}

interface TurnStateStorePort {
  readSoulState?: (tenant?: unknown) => MaybePromise<TurnStateStateRow | null | undefined>;
  readSoulMoodState?: (tenant?: unknown) => MaybePromise<TurnStateMoodRow | null | undefined>;
  listSoulGoals?: (tenant?: unknown, opts?: unknown) => MaybePromise<TurnStateGoalRow[] | null | undefined>;
  getSoulWorkingState?: (tenant?: unknown, opts?: unknown) => MaybePromise<TurnStateWorkingRow | null | undefined>;
  listSoulPersonRelations?: (tenant?: unknown, opts?: unknown) => MaybePromise<TurnStateRelationRow[] | null | undefined>;
  listSoulPersons?: (tenant?: unknown) => MaybePromise<TurnStatePerson[] | null | undefined>;
  listSoulPersonStates?: (tenant?: unknown, opts?: unknown) => MaybePromise<unknown[] | null | undefined>;
  listSoulMoodEvents?: (tenant?: unknown, opts?: unknown) => MaybePromise<unknown[] | null | undefined>;
  /**
   * P6（2026-11-25）：只读生活事实，用来给「手头在干什么」做回落。
   * 取的是 doings 那栏（她这两天在弄的事）。缺席就整段跳过——
   * 没有这条读面时尾巴只剩时间，与从前一致，不外推。
   */
  listSoulAgentLife?: (tenant?: unknown, opts?: unknown) => MaybePromise<TurnStateLifeRow[] | null | undefined>;
}

/** listSoulAgentLife 的窄读面：只要判「她这两天在忙什么」需要的两栏。 */
interface TurnStateLifeRow {
  field?: string;
  statement?: string;
  updated_at?: string;
}

export interface AssembleTurnStateOptions {
  /** 真实 store（结构可选读面）；类型刻意留宽，内部按端口收窄，避免与具体 store 强耦合。 */
  store: unknown;
  tenant: unknown;
  personKey?: string;
  sessionId?: string;
  /** ISO 时间；不传取当前时间。单测据此钉衰减与 stale。 */
  now?: string;
  /** 红线；永远排在最前，不因预算被丢。 */
  redlines?: ReadonlyArray<string>;
  /**
   * 动态段预算（字）。§8 的 400 是整段「标头 + 正文」的上限，调用方若自带标头，
   * 应把标头长度扣掉传进来，否则正文会顶穿总预算或被插件二次裁掉尾行。
   */
  dynamicMaxChars?: number;
}

export interface TurnStateMood {
  valence: number;
  arousal: number;
  label?: string;
  derived: boolean;
  stale: boolean;
}
export interface TurnStateFlags {
  tone: "terse" | "neutral" | "warm";
  /**
   * P3（2026-11-23）：三态。原来的 ask|act 只回答「先问还是先做」，
   * 表达不了「这一刻该收回去」——被冷落、失望、委屈时，正确的动作是少说、不追，
   * 而不是继续问或继续做。withdraw 只在不该干活的时候出现（见下面派生处）。
   */
  initiative: "ask" | "act" | "withdraw";
  repairFirst: boolean;
  evidenceStrict: boolean;
  disclosure: "normal" | "guarded";
  uncertainty: "low" | "medium" | "high";
  goalReminder: boolean;
  /**
   * L5.5（2026-11-24）：这一轮是「沉过又缓回来、且他有一阵没说话」的那一轮。
   * 与 initiative=act 的区别：act 是常态（先做），reconnect 是**这一轮才有的事由**——
   * 让「主动找一句」可被复算、可被 injection/stats 计数，而不是混在每轮都有的 act 里。
   */
  reconnect: boolean;
}
export interface TurnStateAssembly {
  mood: TurnStateMood;
  relation: { facts: string[] };
  goals: { lines: string[]; chars: number };
  working: { focus?: string };
  flags: TurnStateFlags;
  warnings: string[];
  asOf: string;
  stateHash: string;
  evidenceIds: string[];
  flagTrace: string[];
  dynamicText: string;
}

/** §8 技术验收的硬门：动态段 ≤400 字（§6「目标 500 字以内」是目标子预算，见 TURN_STATE_GOALS_MAX_CHARS）。 */
const TURN_STATE_DYNAMIC_MAX_CHARS = 120;
const TURN_STATE_GOALS_MAX_CHARS = 500;
const TURN_STATE_STALE_HOURS = 72;
const TURN_STATE_DUE_HORIZON_MS = 24 * 3600 * 1000;
const TURN_STATE_ARBITRATION = ["红线", "用户明确指令", "事实与证据", "关系修复", "心境表达", "性格风格"] as const;
/**
 * L5.5：哪几种落库标签算「她真的被按下去过」。
 * 与 emotion-behavior.ts 的 STANCE_BY_LABEL 里 withdraw 那几行同口径，但不直接复用那张表：
 * 那张表还会随着姿态口径变（比如以后把「愧疚」改成 deny），而「什么算被冷落」
 * 是判据面的事，不能跟着表现层漂。两边都改的时候必须一起看。
 */
const RECONNECT_WITHDRAW_LABELS = new Set<string>(["失望", "委屈", "失落", "难过", "愧疚", "不安", "悬着"]);
/** 只认 24h 内的那一次沉下去：更早的翻出来会让每轮都像在找人。 */
const RECONNECT_WINDOW_HOURS = 24;

/** 「现在几点」的口语形态：18:40 / 上午九点 / 凌晨一点 —— 不写 ISO，模型照抄 ISO 会带出机器味。 */
function formatClock(nowMs: number): string {
  if (!Number.isFinite(nowMs)) return "这会儿";
  const d = new Date(nowMs);
  const h = d.getHours();
  const m = d.getMinutes();
  const cn = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
  const hourWord = (n: number): string => (n <= 10 ? cn[n] : n < 20 ? "十" + cn[n - 10] : "二十" + (n % 20 === 0 ? "" : cn[n % 20]));
  // 报点的那个「二」口语是「两」：下午两点、凌晨两点，不是「二点」。
  const hourWord12 = (n: number): string => (n === 2 ? "两" : hourWord(n));
  if (h >= 5 && h < 9) return "早上" + hourWord12(h) + "点";
  if (h >= 9 && h < 12) return "上午" + hourWord12(h) + "点";
  if (h >= 12 && h < 14) return "中午";
  // 下午与晚上按口语报 12 小时制：14 点是「下午两点」，不是「下午十四点」；20 点是「八点多」，
  // 23 点是「十一点多」而不是「凌晨二十三点」。
  if (h >= 14 && h < 18) return "下午" + hourWord12(h - 12) + "点";
  if (h >= 18) return hourWord12(h - 12) + "点多";
  return "凌晨" + (h === 0 ? "十二" : hourWord12(h)) + "点";
}

/** 一行内压到 limit 字：超了就断在最后一个逗号处，不留半句。 */
function squeezeOneLine(text: string, limit: number): string {
  const flat = String(text ?? "").replace(/\s+/gu, " ").trim();
  if (flat.length <= limit) return flat;
  const cut = flat.slice(0, limit);
  const at = Math.max(cut.lastIndexOf("，"), cut.lastIndexOf("；"), cut.lastIndexOf("、"));
  return at >= 12 ? cut.slice(0, at) : cut;
}

/**
 * 「刚惦记的事」：优先手头有目标（目标/已逾期/阻塞），否则挑一条关系事实。
 * 都不存在就返回空串 —— 她不欠这个世界一句话。
 */
const STATE_HOUR_MS = 3600_000;

/** 把「多久以前」说成人话：90 分钟内不给标签（说「在做」就够了），拿不到时间返回 ""。 */
function stateAgeLabel(atMs: number, nowMs: number): string {
  if (!Number.isFinite(atMs) || !Number.isFinite(nowMs)) return "";
  const ageMs = nowMs - atMs;
  if (!Number.isFinite(ageMs) || ageMs < 90 * 60_000) return "";
  const hours = Math.round(ageMs / STATE_HOUR_MS);
  if (hours < 24) return "约" + Math.max(1, hours) + "小时前";
  return Math.round(hours / 24) + "天前";
}

function pickPendingLine(goalLines: string[], relationFacts: string[]): string {
  for (const line of goalLines) {
    if (line.startsWith("目标：")) return line.slice(3);
    if (line.startsWith("已逾期：")) return line.slice(4) + "（已经晚了）";
    if (line.startsWith("阻塞：")) return line.slice(3);
  }
  const first = relationFacts.find((line) => String(line ?? "").trim() !== "");
  return first === undefined ? "" : String(first).trim();
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function hashText(text: string): string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return "s" + h.toString(16).padStart(8, "0");
}

function parseEvidenceIds(json: unknown, out: Set<string>): void {
  if (typeof json !== "string" || json === "") return;
  try {
    const parsed: unknown = JSON.parse(json);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === "string" && item !== "") out.add(item);
      }
    }
  } catch {
    // 证据字段损坏只跳过，不阻塞会话。
  }
}

/**
 * 每轮只读装配：读 mood（带衰减）/ 当前 person 的关系边 / 24h 内到期目标 / working，
 * 再按「红线 > 用户明确指令 > 事实与证据 > 关系修复 > 心境表达 > 性格风格」仲裁出离散 flags。
 */
export async function assembleTurnState(options: AssembleTurnStateOptions): Promise<TurnStateAssembly> {
  const port = (options.store ?? {}) as TurnStateStorePort;
  const tenant = options.tenant;
  const now = options.now ?? new Date().toISOString();
  const nowMs = Date.parse(now);
  const redlines = (options.redlines ?? []).map((r) => String(r ?? "").trim()).filter((r) => r !== "");
  const warnings: string[] = [];
  const evidence = new Set<string>();
  let absent = false;

  async function safeRead(invoke: () => unknown): Promise<unknown> {
    try {
      return await invoke();
    } catch {
      absent = true;
      return undefined;
    }
  }

  const stateRow = (await safeRead(() => port.readSoulState?.(tenant))) as TurnStateStateRow | undefined;
  const moodRow = (await safeRead(() => port.readSoulMoodState?.(tenant))) as TurnStateMoodRow | undefined;
  const goalRows = (await safeRead(() => port.listSoulGoals?.(tenant, { limit: 50 }))) as TurnStateGoalRow[] | undefined;
  const persons = (await safeRead(() => port.listSoulPersons?.(tenant))) as TurnStatePerson[] | undefined;
  const relations = (await safeRead(() => port.listSoulPersonRelations?.(tenant, { includeClosed: false }))) as TurnStateRelationRow[] | undefined;
  // 2026-11-27（用户 m01467）：写侧（core/soul/goals.ts 的 buildWorkingState）恒把 session_id
  // 写成空串，这是一条 agent 级锚；这里原先把真实 sessionId 当等值条件传下去，SQL 里
  // `AND session_id = ?` 永远对不上，锚一次都没命中过（实测库里那一行 session_id=""）。
  // 先按真实会话查，给将来的按会话锚留位置；查不到再退回空串那条 agent 级锚。
  const readWorkingRow = async (sessionId: string | undefined): Promise<TurnStateWorkingRow | undefined> =>
    (await safeRead(() => port.getSoulWorkingState?.(tenant, { sessionId, now }))) as TurnStateWorkingRow | undefined;
  let workingRow = await readWorkingRow(options.sessionId);
  if (!workingRow && options.sessionId) workingRow = await readWorkingRow("");
  // P6（2026-11-25）：手头在干什么的回落源。
  // 生产实测 soul_goals 0 行 ⇒ buildWorkingState 返回 null ⇒ soul_working_state 0 行 ⇒ doingChunk 恒空，
  // 尾巴每一轮都只剩「现在：上午九点」。真正的原因不是她没在做事，是「她做事」这件事没有写进 working 表。
  // 回落读 soul_agent_life 的 doings 栏（她这两天在弄的那件事）。不拿 work 类 episode 的 title 顶：
  // 生产实测那些 title 是「任务：<他原话的前几个字>」（「任务：以大肥鱼为例」「任务：那换个话题」），
  // 印出来等于每轮把他的上一条消息抄回给他看，比空着更糟。
  // 只在 working 行真的没给焦点时才回落，工作行在时它优先（那是显式维护的现行目标）。
  // 窗口开大：store 的主排序键是 confidence DESC（那是卡面「这两天」栏要的稳定序），
  // 置信度更高的旧说法会排在前面，只取 3 条可能压根不包含最近那条。这里取 24 条再自己按
  // updated_at 选，选谁由这一层定，不受 store 主排序键影响。
  const workingFallback = workingRow?.current_focus
    ? undefined
    : (await safeRead(() => port.listSoulAgentLife?.(tenant, { status: "active", field: "doings", limit: 24 }))) as
        | TurnStateLifeRow[]
        | undefined;

  const baselineValence = finiteOr(stateRow?.baselineValence, 0);
  const baselineArousal = finiteOr(stateRow?.baselineArousal, 0.3);
  let valence = baselineValence;
  let arousal = baselineArousal;
  let derived = false;
  let stale = false;
  let label: string | undefined = stateRow?.emotionLabel;

  if (moodRow) {
    const updatedMs = Date.parse(String(moodRow.updated_at ?? ""));
    const dtHours = Number.isFinite(updatedMs) && Number.isFinite(nowMs)
      ? Math.max(0, (nowMs - updatedMs) / 3600000)
      : 0;
    const halfLife = finiteOr(moodRow.half_life_hours, 36);
    // 与 emotion.ts 的「2 指数 + 6 个半衰期即过期」同一口径：尾巴与状态段不能对同一心境给出两个答案。
    const staleAfterHours = 6 * (halfLife > 0 ? halfLife : 36);
    stale = dtHours > staleAfterHours;
    if (stale) {
      // 过期只给中性底色，不把旧情绪装成「现在」。
      valence = baselineValence;
      arousal = baselineArousal;
    } else {
      const decay = Math.pow(2, -dtHours / (halfLife > 0 ? halfLife : 36));
      valence = baselineValence + (finiteOr(moodRow.valence, baselineValence) - baselineValence) * decay;
      arousal = baselineArousal + (finiteOr(moodRow.arousal, baselineArousal) - baselineArousal) * decay;
    }
    if (moodRow.label) label = moodRow.label;
    parseEvidenceIds(moodRow.cause_event_ids_json, evidence);
  } else {
    // soul_mood_state 缺失：回退 soul_state，标 derived，不伪造 mood 行。
    // 回退值同样受 72h 约束：soul_state 的 updated_at 也可能是几天前，
    // 旧底色不能冒充「现在」（§9 第 3 条对 derived 同样成立）。
    derived = true;
    const stateUpdatedMs = stateRow?.updatedAt ? Date.parse(String(stateRow.updatedAt)) : Number.NaN;
    const stateDtHours = Number.isFinite(stateUpdatedMs) ? Math.max(0, (nowMs - stateUpdatedMs) / 3600000) : Number.POSITIVE_INFINITY;
    stale = stateDtHours > TURN_STATE_STALE_HOURS;
    valence = stale ? baselineValence : finiteOr(stateRow?.valence, baselineValence);
    arousal = stale ? baselineArousal : finiteOr(stateRow?.arousal, baselineArousal);
  }

  // 判据2（A2-攻击A3 后半）：label 必须与衰减后的偏离同向，不能留着上次 appraisal 的名字。
  label = reconcileMoodLabel(label, valence - baselineValence);

  // 关系：只取当前 personKey 的入边和出边，解析不到 person_unresolved 整段省略。
  const relationFacts: string[] = [];
  let unresolved = false;
  if (options.personKey) {
    const personMap = new Map<string, string>();
    for (const p of persons ?? []) {
      if (p && p.personKey && !p.mergedInto) {
        personMap.set(p.personKey, String(p.displayName ?? "").trim());
      }
    }
    const selfName = personMap.get(options.personKey) ?? "";
    if (selfName === "") {
      warnings.push("person_unresolved:" + options.personKey);
      unresolved = true;
    } else {
      for (const r of relations ?? []) {
        if (!r) continue;
        if (r.validTo) continue;
        if (r.status && r.status !== "active") continue;
        const touches = r.subjKey === options.personKey || r.objKey === options.personKey;
        if (!touches) continue;
        const otherKey = r.subjKey === options.personKey ? String(r.objKey ?? "") : String(r.subjKey ?? "");
        const otherName = (r.subjKey === options.personKey && r.objName)
          ? String(r.objName).trim()
          : (personMap.get(otherKey) ?? "");
        if (otherName === "") {
          warnings.push("person_unresolved:" + (otherKey || r.relId || "rel"));
          unresolved = true;
          continue;
        }
        const pred = String(r.pred ?? "").trim();
        if (pred === "") continue;
        relationFacts.push("你与" + otherName + "：" + pred + (r.direction === "mutual" ? "（彼此）" : ""));
        if (r.eventId) evidence.add(String(r.eventId));
      }
    }
  }
  if (unresolved) relationFacts.length = 0; // fail-closed：整段省略

  // 目标：24h 内到期或已逾期才提醒；blocked 只写阻塞原因，过期行（valid_to 已过）不带入。
  const goalLines: string[] = [];
  let hasBlocked = false;
  for (const g of goalRows ?? []) {
    if (!g) continue;
    const status = String(g.status ?? "active");
    const validToMs = g.valid_to ? Date.parse(String(g.valid_to)) : Number.NaN;
    // 半年前就结束的阻塞不该永久注入（§9 第 3 条对目标同样成立）。
    if (Number.isFinite(validToMs) && Number.isFinite(nowMs) && validToMs < nowMs) continue;
    const dueMs = Date.parse(String(g.due_at ?? ""));
    const dueSoon = Number.isFinite(dueMs) && Number.isFinite(nowMs)
      && dueMs >= nowMs && (dueMs - nowMs) <= TURN_STATE_DUE_HORIZON_MS;
    const expired = Number.isFinite(dueMs) && Number.isFinite(nowMs) && dueMs < nowMs;
    if (status === "blocked") {
      hasBlocked = true;
      const reason = String(g.blocked_reason ?? "").trim();
      if (reason !== "") goalLines.push("阻塞：" + reason);
      // 阻塞同样要能追到事件，否则审计说不清「为什么被挡」。
      if (g.blocked_event_id) evidence.add(String(g.blocked_event_id));
      continue;
    }
    if (status !== "active") continue;
    const title = String(g.title ?? "").trim();
    if (title === "") continue;
    if (expired) {
      goalLines.push("已逾期：" + title);
      if (g.source_event_id) evidence.add(String(g.source_event_id));
    } else if (dueSoon) {
      goalLines.push("目标：" + title);
      if (g.source_event_id) evidence.add(String(g.source_event_id));
    }
  }
  let goalsText = "";
  for (const line of goalLines) {
    const candidate = goalsText === "" ? line : goalsText + NL + line;
    if (candidate.length > TURN_STATE_GOALS_MAX_CHARS) {
      const used = goalsText === "" ? 0 : goalsText.length + 1;
      const remaining = TURN_STATE_GOALS_MAX_CHARS - used - 1;
      if (remaining > 0) {
        goalsText += (goalsText === "" ? "" : NL) + line.slice(0, remaining) + "…";
      }
      break;
    }
    goalsText = candidate;
  }
  const goals = { lines: goalsText === "" ? [] : goalsText.split(NL), chars: goalsText.length };

  // flags：只映射离散行为；仲裁顺序每个进 trace。
  // 六层仲裁必须真的落到 flag 上，只写 trace 是装饰（第二轮评审 MAJOR）：
  // 红线在场时心境不下沉为暖语气，披露一律收敛。
  const repairFirst = hasBlocked;
  const evidenceStrict = stale || hasBlocked;
  // P3（2026-11-23）：心境 → 行为。情绪账本只算「是什么心情」，这一层才把它翻成「要怎么做」。
  // 强度不传：valence 已经衰减过，deviation ≤ -0.25 就说明这一刻真的沉，不是旧账。
  const behavior = behaviorFromMood({ label, valence, baselineValence: baselineValence, arousal });
  const hasRedlines = redlines.length > 0;
  // 偏离（dv）而不是绝对 valence：心境文字（moodLabelForDeviation）本来就读偏离，
  // flag 读绝对值就会出现「文字说偏沉、语气仍 warm」的两套口径。
  const moodDeviation = valence - baselineValence;
  const tone: TurnStateFlags["tone"] = hasRedlines
    ? "neutral"
    : moodDeviation > TURN_STATE_TONE_DEVIATION
      ? "warm"
      : moodDeviation < -TURN_STATE_TONE_DEVIATION
        ? "terse"
        : "neutral";
  const disclosure: TurnStateFlags["disclosure"] = hasRedlines || evidenceStrict || repairFirst ? "guarded" : "normal";
  // 收回优先于「先问/先做」：这是关系层的动作，不是任务层的排程。
  // 但当证据门或关系修复在场时不用收回——那两种情形本来就该先说清楚，
  // 收回去会把「该修的」变成「闹脾气」（旧口径 ask 在那种场合是对的，不动）。
  // L5.5（2026-11-24）：被冷落过、那一阵已经过去、他又一直没说话 → 这一轮可以我先开一句。
  // 门槛用时间，不用「心境数值回到哪」：实测心境半衰期 36h，从 -0.5 缓回 -0.05 要 ~90h，
  // 而判据给的是「24h 内主动找话」——拿「缓回来」当门槛，这一条在窗口内永远不成立，
  // 等于写了一个物理上做不到的动作。三条件：
  //   ① 24h 内账本落过 withdraw 类标签（被冷落确实发生过，不是我想找他说话）；
  //   ② 那一次距今 ≥ RECONNECT_AFTER_HOURS（当下那一阵已经过去，不在疼的时候贴上去）；
  //   ③ 他沉默 ≥ 同一时长（他没在说话，我不插嘴）。
  // shouldReconnect 是姿态层的成对判定（-0.25 进入 / -0.05 退出），管的是「什么时候不再收回」，
  // 不是「什么时候能开口」；两者时间尺度差一个量级，复用会把判据钉死在 90h 上。
  let reconnecting = false;
  let silenceHours = 0;
  let withdrawHoursAgo = Number.POSITIVE_INFINITY;
  // L5.5（2026-11-24 05:40）：红线不再整体挡掉 reconnect。
  // 红线管的是「怎么说」（tone / disclosure / 行为句），reconnect 管的是「这一轮有没有事由」；
  // 把事实判定关进表达闸，等于只要 agent 声明过红线这条判据在生产上就永远取不到样本 ——
  // 生产 agent 六条红线恒在，实测沉默 2.02h、落标签 3.02h、deviation +0.356 三条全满足，线上仍 false。
  // 只有红线**明说**不许主动开口时，才连事实一起压掉。
  const reconnectSuppressedByRedline = redlines.some((r) => /(?:不|别|禁止|不要)[^，。；]{0,6}(?:主动|找话|开口|先说话|寒暄)/u.test(r));
  if (!repairFirst && !reconnectSuppressedByRedline) {
    const currentDeviation = valence - baselineValence;
    const personStateRows: TurnStatePersonStateRow[] | undefined =
      (await safeRead(() => port.listSoulPersonStates?.(tenant, { limit: 20 }))) as TurnStatePersonStateRow[] | undefined;
    const lastInteraction = (personStateRows ?? [])
      .map((row) => Date.parse(String(row?.last_interaction_at ?? "")))
      .filter((ms) => Number.isFinite(ms));
    if (lastInteraction.length > 0 && Number.isFinite(nowMs)) {
      silenceHours = Math.max(0, (nowMs - Math.max(...lastInteraction)) / 3600000);
    }
    // 「沉下去过」只看账本里的标签，不从 delta_valence 反推过去的值：
    // 心境是带半衰期的，十几分钟前的 -0.25 现在可能只剩 -0.02，
    // 用「当前值 - 历史 delta」会把过去的深谷算成一个小坑甚至算出正值，那是假精度。
    // 标签是当时那一刻的判定，落库后不再漂移，拿它当「她确实被按下去过」的凭据才可靠。
    const moodEventRows: TurnStateMoodEventRow[] | undefined =
      (await safeRead(() => port.listSoulMoodEvents?.(tenant, { limit: 20, kind: "appraisal" }))) as TurnStateMoodEventRow[] | undefined;
    for (const row of moodEventRows ?? []) {
      const labelText = String(row?.label ?? "").trim();
      if (!RECONNECT_WITHDRAW_LABELS.has(labelText)) continue;
      const atMs = Date.parse(String(row?.at ?? ""));
      if (!Number.isFinite(atMs) || !Number.isFinite(nowMs)) continue;
      const hours = Math.max(0, (nowMs - atMs) / 3600000);
      // 只认 24h 内的那一次：再早就不是「这一阵被冷落」，翻旧账会让每轮都像在找人。
      if (hours > RECONNECT_WINDOW_HOURS) continue;
      if (hours < withdrawHoursAgo) withdrawHoursAgo = hours;
    }
    // ① 的 24h 窗口在循环里已经筛过，这里只剩三条：
    // ② 那一阵过去（落标签距今 ≥ RECONNECT_AFTER_HOURS）；③ 他没在说话（沉默同样时长）；
    // ④ 此刻不再落在 withdraw 的进入区（deviation ≤ -0.25）——还在那个区间里就是当下正疼，
    //    这时候贴上去不是「主动找话」是撒盐；等它回到 -0.25 以上（本库实测约 13h）再开口。
    // 注意 ④ 用的是**进入线**不是退出线：退出线（-0.05）要 ~90h，用它等于把判据钉死。
    // withdrawHoursAgo 为 Infinity 表示窗口里一条都没有：没有「被冷落过」这件事，别拿 Infinity 当「很久以前」。
    reconnecting = Number.isFinite(withdrawHoursAgo)
      && silenceHours >= RECONNECT_AFTER_HOURS
      && withdrawHoursAgo >= RECONNECT_AFTER_HOURS
      && currentDeviation > WITHDRAW_ENTER_DEVIATION;
  }
  // reconnect 压过 withdraw：数值上已经回来了，姿态却还挂在旧标签（例如 label 仍是「失望」）时，
  // 继续「不主动找话」就是把她按在自己的旧情绪里。
  const withdrawing = behavior !== null && behavior.kind === "withdraw" && !repairFirst && !evidenceStrict && !reconnecting;
  const initiative: TurnStateFlags["initiative"] = reconnecting
    ? "act"
    : withdrawing
      ? "withdraw"
      : repairFirst || evidenceStrict
        ? "ask"
        : "act";
  const uncertainty: TurnStateFlags["uncertainty"] = stale || absent ? "high" : derived ? "medium" : "low";

  if (absent) warnings.push("absent");
  if (derived) warnings.push("derived");
  if (stale) warnings.push("stale");

  /**
   * 回落取 doings：她这两天在弄的那件事，不是今天的待办。
   * 只剥时间状语（「这两天/最近/这几天/正在/刚」），**保留「在」**。
   *
   * 2026-11-27（用户 m01467）：排序不再交给 store。生产实测那天取到的是两天前那条 doings
   * （置信度 0.6），另两条较新的 confidence 0.5——store 主排序键 confidence DESC 把旧说法
   * 顶在前面，所以「按置信度取头几条」在这件事上是错的判据：现在在做什么只由时间决定。
   * 这里自己按 updated_at 取最近一条，并把时间带出去标龄。
   */
  const fallbackFocus = (
    rows: TurnStateLifeRow[] | undefined,
  ): { text: string; atMs: number } | undefined => {
    let best: { text: string; atMs: number } | undefined;
    for (const row of rows ?? []) {
      if (String(row?.field ?? "doings") !== "doings") continue;
      const text = String(row?.statement ?? "")
        .trim()
        .replace(/^(?:我)?(?:这两天|最近|这几天|正在|刚)(?=在|把|弄|写|改|做|对|跑)/u, "")
        .trim();
      if (text === "") continue;
      const parsed = Date.parse(String(row?.updated_at ?? ""));
      const atMs = Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
      if (best === undefined || atMs > best.atMs) best = { text, atMs };
    }
    return best;
  };
  const working = {
    focus: workingRow?.current_focus
      ? String(workingRow.current_focus).trim()
      : fallbackFocus(workingFallback)?.text,
  };
  /** 这条聚焦是多久以前的事：锚自己的 updated_at，回落行的 updated_at；都没有就是 NaN。 */
  const workingAtMs = workingRow?.current_focus
    ? Date.parse(String(workingRow.updated_at ?? ""))
    : (fallbackFocus(workingFallback)?.atMs ?? Number.NaN);

  // —— 动态段（P5 / ADR-0030 D3）：处境一行，≤120 字，必须来自 State ——
  // 旧版是「六条红线 + 优先级 + 证据 + 做事 + 行为 + 语气 + 说法」共 232 字常量，每轮一字不差。
  // 常量越厚，方差越小：109 条真实回复里 106 条正好两段、开口字集中在「诶/嗯/那」、
  // 带问句只有 3 条 —— 这是「每一轮都被告诉该怎么演」的直接后果（ADR-0030 根因：因果顺序反了）。
  // 新版只交这一轮真实存在的几件事：现在几点、手头在干什么（soul_working_state）、
  // 心里什么味道（mood 连续量）、刚惦记着什么（目标/关系）。全没有时只剩时间，
  // 仍然是「每轮不同」，不是常量。
  const clockText = formatClock(nowMs);
  const situationChunks: string[] = [];
  // 「在做」必须带上它自己的时间：超过 stale 闸的就不进处境行——那是过去的事，
  // 说成现状就是幻觉的来源（2026-11-27 用户 m01467）。
  const doingChunk = ((): string => {
    if (working.focus === undefined || working.focus === "") return "";
    if (Number.isFinite(workingAtMs) && nowMs - workingAtMs > TURN_STATE_STALE_HOURS * STATE_HOUR_MS) return "";
    let body = squeezeOneLine(String(working.focus), 40);
    if (body === "") return "";
    // 「在做：」自带「在」，body 再带一个就成了「在做：在把补丁对完」——去掉句首那个。
    if (body.startsWith("在")) body = body.slice(1);
    if (body === "") return "";
    const age = stateAgeLabel(workingAtMs, nowMs);
    return age === "" ? "在做：" + body : "在做：" + body + "（" + age + "）";
  })();
  if (doingChunk !== "") situationChunks.push(doingChunk);
  const moodChunk = behavior !== null ? String(behavior.mood ?? "") : "";
  if (moodChunk !== "") situationChunks.push(moodChunk);
  // 关系事实不进处境行：那是静态关系（「你与captain：上级」），不是「刚惦记着什么」；
  // 它们已经有一份在稳定前缀的【关于对面】里，这里再印一次只会被读成当前念头。
  const pendingChunk = pickPendingLine(goals.lines, []);
  if (pendingChunk !== "") situationChunks.push(squeezeOneLine(pendingChunk, 36));
  // reconnect 是事实不是指令：只说「有一阵没听见他」，怎么开口由她自己定。
  if (reconnecting) situationChunks.push("有一阵没听见他");
  const renderSituation = (): string =>
    "现在：" + clockText + (situationChunks.length > 0 ? "，" + situationChunks.join("｜") : "");
  // 调用方可以再收窄（护栏测试与窄窗口通道都靠它）。传了非正数就等于「放不下任何处景」，
  // 与传 0 同义，不做「0 = 不限」这种反直觉特例——预算为 0 就该老实交空串。
  const dynamicBudget = options.dynamicMaxChars === undefined
    ? TURN_STATE_DYNAMIC_MAX_CHARS
    : Math.max(0, Math.floor(finiteOr(options.dynamicMaxChars, TURN_STATE_DYNAMIC_MAX_CHARS)));
  let dynamicText = renderSituation();
  let situationTrimmed = 0;
  while (dynamicText.length > dynamicBudget && situationChunks.length > 0) {
    situationChunks.pop();
    situationTrimmed += 1;
    dynamicText = renderSituation();
  }
  // 预算小到连「现在：三点多」都放不下：整段给空串，不交半句。
  // 空串是「这一轮没有处境可交代」，与「预算被挤掉」靠 warning 区分，不靠残句。
  if (dynamicText.length > dynamicBudget) {
    dynamicText = "";
    situationTrimmed += 1;
  }
  // 预算丢弃只报一档：新版整段只有一行，分档计数已经没有意义。
  if (situationTrimmed > 0) warnings.push("budget_dropped:dynamic:1/1");
  const goalReminder = goals.lines.some((line) => line.startsWith("目标：") || line.startsWith("已逾期："));

  const flags: TurnStateFlags = {
    tone,
    initiative,
    repairFirst,
    evidenceStrict,
    disclosure,
    uncertainty,
    goalReminder,
    reconnect: reconnecting,
  };
  const flagTrace: string[] = [];
  for (const level of TURN_STATE_ARBITRATION) flagTrace.push("仲裁：" + level);
  if (hasRedlines) flagTrace.push("仲裁生效：红线压过心境表达 → tone=neutral、disclosure=guarded");
  if (situationTrimmed > 0) flagTrace.push("预算丢弃：dynamic:" + situationTrimmed);
  flagTrace.push("flag tone=" + flags.tone);
  flagTrace.push("flag initiative=" + flags.initiative);
  flagTrace.push("flag repairFirst=" + flags.repairFirst);
  flagTrace.push("flag evidenceStrict=" + flags.evidenceStrict);
  flagTrace.push("flag disclosure=" + flags.disclosure);
  flagTrace.push("flag uncertainty=" + flags.uncertainty);
  flagTrace.push("flag goalReminder=" + flags.goalReminder);
  if (reconnecting) flagTrace.push("flag reconnect=true（隔 " + Math.round(silenceHours) + "h 没说话，" + Math.round(withdrawHoursAgo) + "h 前被冷落过，那一阵已过去）");

  const evidenceIds = Array.from(evidence);
  const stateHash = hashText(JSON.stringify({
    v: Math.round(valence * 1e4) / 1e4,
    a: Math.round(arousal * 1e4) / 1e4,
    derived,
    stale,
    warnings,
    relationFacts,
    goals: goals.lines,
    flags,
    evidenceIds,
    // §9 第 10 条：hash 要能区分「注入了什么」，所以「现在」与整段动态文本都要进哈希。
    working: working.focus ?? "",
    dynamicText,
  }));

  return {
    mood: { valence, arousal, label, derived, stale },
    relation: { facts: relationFacts },
    goals,
    working,
    flags,
    warnings,
    asOf: now,
    stateHash,
    evidenceIds,
    flagTrace,
    dynamicText,
  };
}
