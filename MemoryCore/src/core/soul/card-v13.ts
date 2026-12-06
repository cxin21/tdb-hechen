/**
 * 人格卡 v13：表演层九块（spec: docs/specs/2026-11-10-persona-card-v13-performance-layer.md）。
 *
 * 与 v12 的关系：v13 只换「正文怎么写、每块从哪来」，不换渲染骨架——
 * 卡尾注释、版本号沿用；hash 自 P5 起只看正文（读法常量已移出卡面，见下）。
 * v12 的 11 块渲染器已在阶段 4 删除，`card.ts` 只剩红线截断/去重与 CardSegment 形状；
 * 本模块不带任何开关键，没有 v12/v13 运行时切换，也没有「底色 <0.05 复用上一版」的旁路——
 * 谁渲染都是 v13（`assembleSoulCard` 是唯一入口，hash 只跟正文走）。
 *
 * 三条硬纪律（来自 spec §7，测试兜底）：
 *  1) 正文不出现 Markdown：不加 `##`、不加粗、不列表、不做表格；块标题是纯文本一行。
 *  2) 对对方一律说「你」，不把「用户」当关系对象；也不用「我站在……这边」当独立行。
 *  3) 找不到来源就不渲染：缺数据整块省略并在 warnings 里留 `block_omitted:<块名>`，
 *     不补占位、不写样品台词、不拿别的块冒充。
 */
import { createHash } from "node:crypto";
import { clampRedlines } from "./card.js";
import type { CardRedline, CardSegment } from "./card.js";
import { isReusableAffectObject, isStoredEmotionExpired } from "./emotion.js";
import { outcomeScore } from "../store/soul-self-store.js";
import type { SoulCalibrationRow } from "../store/soul-event-types.js";
import type { MoodTone } from "./temperament.js";
import { moodBehaviorLine, moodToneFromMood } from "./temperament.js";
import type { TemperamentParams } from "./temperament.js";

/** v13 版本号：卡尾注释与 payload 都写它，读侧据此区分两套渲染器。 */
export const CARD_V13_SCHEMA_VERSION = "13";

/**
 * 整卡硬顶（spec §8 原为 2400；P2 扩容见下）：目标 1900–2250，硬顶 2480。
 * 预算口径：单块上限之和（见 CARD_V13_BLOCK_MAX_CHARS）= 2400，块标题与块间空行 ≤ 80，2400 + 80 = 2480；
 * P2（2026-11-23）整卡 2480→2580：生活块单独上限 320→420，多出的 100 字从整卡余量里扣（表内不动）。
 * 加块上限时必须同步加这里，否则「各块上限之和 + 标题开销 > 总上限」会让整卡硬顶失真。
 */
export const CARD_V13_MAX_CHARS = 2580;
/** 身份段硬顶（注入在最前面的稳定段）。 */
export const CARD_V13_IDENTITY_MAX_CHARS = 1200;
/** 末尾锚硬顶（每轮末尾的极短复述）。 */
export const CARD_V13_ANCHOR_MAX_CHARS = 460;
/** 目标区间，仅用于报告/断言，不参与裁剪。 */
export const CARD_V13_TARGET_MIN = 1900;
export const CARD_V13_TARGET_MAX = 2250;

/**
 * 预算总闸（2026-11-23 拍板：先不设预算，让人格卡完整注入，再改卡面提示词）。
 *
 * false = 五处裁剪全部旁路：
 *  1) 单块字数裁剪（capBlockLines 不再丢行/截行）；
 *  2) 整卡让位（CARD_V13_BUDGET_STEPS 不再执行）；
 *  3) 身份段超 1000 的丢块循环（不再先丢说话再丢性格）；
 *  4) 末尾锚超 460 的两级丢行（不再先丢「现在」再减「第一眼」）；
 *  5) 九块里除「现在」外全部进身份段 —— 「我们/记得/最近的变化」不再只活在整卡正文里。
 *
 * A5（2026-11-23）：唯一在稳定段被剔除的是「现在」。理由是注入时机：心境是唯一一类
 * 每轮都会变的东西，而这两段被插件冻结 6 小时（dsh-plugin/src/persona-card.ts:91-98），
 * 同一份心境于是在稳定段说一次、末尾锚再说一次、每轮尾巴（GET /v3/soul/turn）再说一次 ——
 * 前两次停在 6h 前，与尾巴当场打架。现在它只由每轮尾巴承担：那一层本来就是「此刻」。
 * 卡面正文（card.text）逐字不变，只有两段注入载荷少了这一块，由 coverage 自陈。
 *
 * 常量本身一个不改（2480/1000/460 与单块上限原样保留），关掉的是「按字数砍」这个动作，
 * 不是口径记录：GET /v3/soul/card 仍能读到原值，coverage 也会如实报 injectedChars。
 * 回退：把它改回 true 即逐字恢复旧行为（测试里按这个开关分叉）。
 */
export const CARD_V13_BUDGET_ENFORCED = false;

/** 九块顺序（正文就按这个顺序拼）。 */
export const CARD_V13_BLOCK_ORDER = [
  "firstLook",
  "life",
  "character",
  "voice",
  "us",
  "now",
  "memory",
  "boundaries",
  "recent",
] as const;

export type CardV13BlockKey = (typeof CARD_V13_BLOCK_ORDER)[number];

export const CARD_V13_BLOCK_TITLES: Record<CardV13BlockKey, string> = {
  firstLook: "第一眼",
  life: "生活",
  character: "性格",
  voice: "说话",
  us: "我们",
  now: "现在",
  memory: "记得",
  boundaries: "边界",
  recent: "最近的变化",
};

/**
 * 单块上限（spec §8，表内合计 2400，留 80 字给块标题与块间空行；2400 + 80 ≤ CARD_V13_MAX_CHARS）。
 * 注意这是「超过就先丢这一块的后几行」，不是硬截断：红线类行受保护，见 `capBlockLines`。
 * P2（2026-11-23）：life 表内仍是 260，实际由 LIFE_BLOCK_MAX_CHARS=420 覆盖（载体两行 + 她自己
 * 三行 + human 三行的最小完整形态）；整卡硬顶 2480→2580、身份段 1000→1200 同步抬高。
 * 表内数值不动，因为「各块之和 + 标题开销 ≤ 整卡硬顶」这条不变量要靠表本身成立；
 * 覆盖值属于单块特例，写在它自己的常量上（同一处注释说明为什么只有这一块有特例）。
 *
 * P2（2026-11-20）：character 300→400、boundaries 180→230。原值下 identity 层原句组成的
 * 行为锚只能落 3 行（「21 条只渲染 3 条」），边界块也只能装 2 条（boundary 层上限 2 条 × 单条上限）。
 * 各 +100/+50 后分别多放 1–2 行 / 1 行；总上限同步 2400→2480，保证「各块上限之和 ≤ 总上限」。
 */
export const CARD_V13_BLOCK_MAX_CHARS: Record<CardV13BlockKey, number> = {
  firstLook: 220,
  life: 260,
  character: 400,
  voice: 220,
  us: 320,
  now: 220,
  memory: 300,
  boundaries: 230,
  recent: 230,
};

/** 块来源：声明层 / 观察层 / 推算 / 结构化（阶段 2 才有）/ 缺席。 */
export type CardV13Source = "declared" | "observed" | "derived" | "structured" | "absent";
export type CardV13Confidence = "high" | "medium" | "low" | "absent";

/**
 * 整卡超预算时的让位顺序（spec §8）：先丢块，再减行。
 * 永不丢：第一眼、性格（至少两条行为锚）、边界（含红线）。
 */
export const CARD_V13_BUDGET_STEPS: ReadonlyArray<
  { kind: "block"; key: CardV13BlockKey } | { kind: "trim"; key: CardV13BlockKey; maxLines: number }
> = [
  { kind: "block", key: "recent" },
  { kind: "block", key: "life" },
  { kind: "trim", key: "us", maxLines: 2 },
  { kind: "trim", key: "now", maxLines: 2 },
  { kind: "trim", key: "memory", maxLines: 2 },
  { kind: "trim", key: "character", maxLines: 3 },
];

/** 一行正文 + 它来自哪几条证据（空数组 = 这一行没有可回指的证据，通常来自声明层）。 */
export interface CardV13Line {
  text: string;
  evidenceIds?: string[];
  /**
   * voice 层的逐字原话（soul_persona.meta.fewShot，抽取时已过 verifyVoiceFewShots 的逐字闸）。
   * 这是卡上唯一的一阶语体证物：形容词说「我说话短」，原话说「「这条我不认」」。
   * 2026-11-23：这字段在 card-service 的装配行被 string[] 抹掉过一版，卡上一条原话都没有。
   */
  fewShot?: string[];
}

/**
 * 心境输入：基线取 soul_state；现值优先取 soul_mood_state（阶段 2），
 * 没有慢心境行时才回退 soul_state 的即时读数（样张 §正式实现口径 4）。
 */
export interface CardV13Mood {
  valence: number;
  arousal: number;
  baselineValence: number;
  baselineArousal: number;
  emotionLabel?: string;
  emotionObject?: string;
  /** A2（2026-11-18）：强度与发生时刻。缺省=未知（老调用方），仍按原样渲染；
   *  两个都有时按 emotion.ts 的到期判据门一次，过期就不写「心里那点X还在」。 */
  emotionIntensity?: number;
  emotionAt?: string;
  /** A2：落库时刻（写入时强度已按半衰期衰减），过期判据必须从这一刻起算，不能拿事件时刻二次衰减。 */
  emotionWrittenAt?: string;
}

/** soul_mood_state 的一行：慢心境现值（不是 soul_state 的即时情绪）。 */
export interface CardV13MoodState {
  label: string;
  valence: number;
  arousal: number;
  intensity: number;
  /** 造成这次心境的事件 id（卡上只做证据回指，不进正文）。 */
  causeEventIds?: string[];
  /** A2：soul_mood_state.updated_at。过期判据的起算点（强度已是写入时衰减值）。 */
  updatedAt?: string;
}

/** soul_person_state 的一行：四轴连续状态（默认 0.5，只有偏离足够大才写进卡）。 */
export interface CardV13PersonState {
  personKey: string;
  /** 由 soul_person.displayName 解析；解析不到就整条省略并给 person_unresolved。 */
  name: string;
  trust: number;
  affinity: number;
  respect: number;
  obligation: number;
  evidenceIds?: string[];
}

/** soul_person_relation 的一条现行关系事实（「你与<名字>：<谓词>」）。 */
export interface CardV13RelationFact {
  text: string;
  evidenceIds?: string[];
}

/** soul_working_state 的一行：本轮注意力锚（过期行由读侧过滤，不拿三天前的当现在）。 */
export interface CardV13WorkingState {
  /** 只在有锚时给；只欠着问题、没有在做的事时可以缺。 */
  currentFocus?: string;
  openQuestions: string[];
  currentGoalId?: string | null;
}

/** soul_goals 的一条：只接还在进行的目标（active/blocked；终态不复活）。 */
export interface CardV13Goal {
  goalId: string;
  title: string;
  status: "active" | "blocked";
  blockedReason?: string;
  priority?: number;
  evidenceIds?: string[];
}

/**
 * 阶段 2 的结构化输入。所有字段都可缺：缺哪层就省略对应的行，
 * 不拿 persona 行或旧数值补位（spec §7「找不到来源就不渲染」）。
 */
export interface CardV13Structured {
  /**
   * true = 调用方已按在场者限定范围。此时「我们」只认 structured 的关系事实/状态，
   * 不再回退 persona 的 relationship 行（fail-closed，避免把 A 的关系史漏进 B 的卡）。
   */
  personScoped?: boolean;
  relations?: CardV13RelationFact[];
  personStates?: CardV13PersonState[];
  /** 慢心境；缺省时回退 input.mood（soul_state 即时读数）。 */
  mood?: CardV13MoodState | null;
  working?: CardV13WorkingState | null;
  goals?: CardV13Goal[];
  /**
   * R26-2：上一张卡锚段的档位（由 card-service 从上一份快照正文解析）。
   * 锚句是「比基线X，Y。」的单点比较，10 分钟 tick 会让处在带边的值每 tick 翻面；
   * 带上上一档才能做滞回——Round28 起只有反向跨过 ±0.15 才换档，档内抖动一律留在原档。
   */
  previousAnchor?: { tone?: string; energy?: string };
}

export interface SoulCardV13Input {
  /** 全部 voice 条目上的逐字原话（不限于活下来的行）；用于「说话」块的语体证物。 */
  voiceQuotes?: ReadonlyArray<string>;
  /** 渲染用的「现在」（过期判据用）；缺省取真实时钟。可注入才能让过期断言与时钟无关。 */
  now?: string;
  profile: {
    name: string;
    nameSource?: "declared" | "skeleton";
    pronoun?: string;
    selfImage?: string;
    voice?: string;
    purpose?: string;
    /**
     * 载体面（H）：形象进「第一眼」，常驻场景与随身物进「生活」。
     * 外部人格卡（Character Card V1/V2/V3、酒馆写作指南）都把这三样当行为简报的一部分：
     * 「桌上常有一杯凉掉的茶」比「我很投入」更像一个人。我们过去七个设定字段里一个都没有。
     */
    appearance?: string;
    habitat?: string;
    belongings?: string;
    /**
     * 生活面（P2）：喜欢什么、受不了什么、平常在干什么。
     * 载体是布景，换一套布景她还是她；偏好不是——「最爱白米饭，没有之一」
     * 才是能被追问、能被违背、能让她真的高兴或嫌弃的东西。
     */
    likes?: string;
    dislikes?: string;
    routine?: string;
    /**
     * P2（2026-11-24）：从事件里提炼出来的生活事实（soul_agent_life，观察层）。
     * 与上面三栏的**分工必须分清**：上面是「人填的设定」，这里是「我从她说过的话里看出来的」。
     * 同一栏两处都有时只印设定的——设定是她本人的口径，观察是我的推断，可信度不同，
     * 混在一起印会让「她说的」与「我猜的」变得分不出来。
     * 设定栏为空时才用观察行补位：那时卡上这一栏本来什么都没有，补一句有证据的，
     * 比留白让她在「你想吃什么」上只能临场演要好。
     */
    lifeObserved?: {
      likes?: ReadonlyArray<string>;
      dislikes?: ReadonlyArray<string>;
      routine?: ReadonlyArray<string>;
      /** P6（2026-11-25）：这两天在弄什么（有起止的一段日子，不是习惯）。 */
      doings?: ReadonlyArray<string>;
    };
    redlines?: CardRedline[];
  };
  /** 观察层（soul_persona）按层切好的行；调用方负责在场者过滤与新鲜度判定。 */
  lines?: {
    human?: CardV13Line[];
    relationship?: CardV13Line[];
    identity?: CardV13Line[];
    values?: CardV13Line[];
    boundary?: CardV13Line[];
    voice?: CardV13Line[];
    self?: CardV13Line[];
    narrative?: CardV13Line[];
  };
  mood?: CardV13Mood | null;
  /** 阶段 2：soul_person_state / soul_mood_state / soul_goals / soul_working_state / soul_person_relation。 */
  structured?: CardV13Structured;
  /**
   * 六轴翻译层的行为参数（方向、句长档、软硬）。
   * 由 card-service 用 temperamentFromState(...) 算好再传进来。
   *
   * P6（2026-11-25）：它不再变成卡上那句话。原来渲染层拿它拼「我说话是这样：…」，
   * 那是把六个轴的数值平均成人话——既是参数冒充性格，又把「怎么说话」规定死了。
   * 现在参数只留在判侧（sentenceMax 判句长、temperamentViolations 判违约），
   * 渲染层与注入面都不再消费它。字段保留是为了不改调用方签名与既有读数。
   */
  temperament?: TemperamentParams | null;
  /**
   * A2r5/D3：心境 → 表达档（纯函数 moodToneFromMood 的结果）。
   * 六轴那行回答「我平时怎么说」，这一档回答「我这会儿怎么说」；两行都进卡，读卡的人才知道
   * 「比基线偏沉」不只是描述，而是要求他话收着说。缺省 = 没有心境输入，不写这一行。
   */
  moodTone?: MoodTone | null;
  /**
   * DD4（2026-11-23）：这几轮的情绪走向，一句话、不带数字。
   * 由 card-service 用 moodTrendCardLine 从 soul_mood_events 算出——同一条方向过去只进
   * 每轮尾巴（turn-state 的 trendLine），稳定卡上一个字都没有，于是卡面永远是「此刻」，
   * 看不出「她这几轮是缓过来了还是一直压着」。数字只留在尾巴，卡上不印。
   */
  moodTrendLine?: string | null;
  /**
   * 底色标签。数值（act）只用来排序与判 seeded，绝不进正文；进正文的只有 gloss 那句话。
   * direction 是六轴方向向量，用来分「底子」与「例外」两极（见 traitLines）。
   */
  labels?: Array<{
    label: string;
    act: number;
    /** 六轴方向：投影层给的是 AxisVector（轴名 → 权重），也允许裸数组。只用来分两极。 */
    direction?: Record<string, number> | ReadonlyArray<number>;
    gloss?: string;
  }>;
  /**
   * E3/E4（2026-11-23）：写进正文的「底子 / 例外」两行专用的一阶证物。
   *
   * 为什么不能直接用 labels：labels 是面板口径的 top-5，要过 show（act ≥ 0.5）门槛。
   * 而「例外」这一类恰恰是 act 最低的那条——它被 show 挡掉是正常的，可它又是唯一能说明
   * 「这条底子会被他自己破掉」的证物（生产：先报后收 act=0.357，被挡，卡上就永远只有底子没有例外）。
   * 所以正文取料走这一路：只要求「有 gloss、没 dormant」，不要求 act 过门槛。
   */
  traitEvidence?: Array<{
    label: string;
    act: number;
    direction?: Record<string, number> | ReadonlyArray<number>;
    gloss?: string;
  }>;
  /**
   * B1/B4（2026-11-23）：从事件层聚出来的「什么情形 → 我一贯怎么应」。
   *
   * 为什么不能只靠 identity 原句：生产 104 条 active 人格行里，同时带条件从句与动作的只有 0 条
   * （identity 21 条全是「宁可…也不…」取舍句）。而 115 条真实事件按反应首句归类，能聚出
   * 「被追责 → 先说清改到哪一步」「被当面指出不对 → 先认下来，再改」这种跨会话稳定的族。
   * 那些族从来没进过卡，因为事件层不在卡的读面上（见 reaction.ts 头注释）。
   *
   * 缺省 = 没有足够稳定的族：不写任何反应句，也不拿单次事件编一条出来。
   */
  reactions?: ReadonlyArray<{ when: string; then: string; cases: number; sessions: number; evidenceIds?: string[] }>;
  /**
   * P4：soul_calibration 的原始行（只读）。卡面「记得」块按域写出把握度与实际结果，
   * 句中的次数/均值必须能由这些行复算——所以收原始行，不收调用方算好的一句结论。
   * 缺省 = 没有校准数据：不渲染校准句，也不把块的 confidence 写死成 high/medium。
   */
  calibration?: ReadonlyArray<SoulCalibrationRow>;
  version: number;
}

export interface CardV13BlockMeta {
  id: CardV13BlockKey;
  title: string;
  /**
   * 这一块正文的字符数（不含块标题；0 = 这一块没有素材，整块省略）。
   *
   * ADR-0030 D2 之后卡面只收第一眼/我们两段（2026-11-25 第二轮又把红线移出卡面），其余块有内容也不进卡。
   * 所以 chars 记的是「这一块有多少字」，不是「这一块有多少字进了卡」——后者看 inCard。
   * 从前两者同义，锚卡之后必须分开，否则读的人会以为生活块是空的。
   */
  chars: number;
  /** 这一块的正文有没有进卡面（卡面只收 who/relation 两段，红线走注入面的 redline 段）。 */
  inCard: boolean;
  /** 这一块渲染出来的正文（未进卡的块也照样给出，便于核对「数据到了但没进卡」）。 */
  text: string;
  source: CardV13Source;
  confidence: CardV13Confidence;
  evidenceIds: string[];
  warnings: string[];
}

export interface PersonaCardV13Snapshot {
  schema: "13";
  version: number;
  hash: string;
  text: string;
  chars: number;
  blocks: CardV13BlockMeta[];
  /** 块 id → 来源；省略的块是 "absent"。响应里的 `sources` 用它。 */
  sources: Record<CardV13BlockKey, CardV13Source>;
  warnings: string[];
  /** 正文签名（不含读法常量与卡尾注释），用于「同输入不重渲染」。 */
  signature: string;
}

interface BuiltV13Block {
  id: CardV13BlockKey;
  lines: string[];
  source: CardV13Source;
  confidence: CardV13Confidence;
  evidenceIds: string[];
  /** 每一行自己的证据（与 lines 同序同长）：预算减行后据此重算 evidenceIds，只算留下的行。 */
  lineEvidence: string[][];
  warnings: string[];
  /** 尾部这些行不可丢（红线逐条 verbatim）。 */
  protectedTail: number;
}

/**
 * 只有声明层块保留固定来源：设定是用户自己写的，没有「被证据证伪」这回事。
 * 其余块的 confidence 在 `blockOf` 里按这一块实际留下的行有没有证据回指来推（P4），
 * 不再整块写死 high/medium——没有证据的观察行不该顶着 medium 进模型。
 */
const DECLARED_BLOCK_SOURCE: Partial<Record<CardV13BlockKey, CardV13Source>> = {
  firstLook: "declared",
  life: "declared",
  voice: "declared",
  boundaries: "declared",
};

/** 由数据推 confidence：声明层没有可证伪问题；推算层最低；其余看这一块有没有证据回指。 */
function confidenceFromData(
  source: CardV13Source,
  lineEvidence: ReadonlyArray<ReadonlyArray<string>>,
): CardV13Confidence {
  if (source === "absent") return "absent";
  if (source === "declared") return "high";
  if (source === "derived") return "low";
  return lineEvidence.some((ids) => ids.length > 0) ? "medium" : "low";
}

/** 「记得」块最多写两个域：再多会退化成校准报表（与 spec §4.5 同一取舍）。 */
export const CARD_V13_CALIBRATION_MAX_DOMAINS = 2;

/**
 * 校准句的最小样本门槛（2026-11-23）：少于这个样本数的域不出句。
 * 生产实测 1 次样本也上卡（「在gitlab_manage_projects上，我给自己九成把握，1 次里没成 1 次。」），
 * 那不是认识，是把一次意外当规律。3 次以下一律不写，读数留在 soul_calibration 里可查。
 */
export const CARD_V13_CALIBRATION_MIN_SAMPLES = 3;

/** 把握度措辞：只落档位、不写百分数；阈值固定，数字仍可从 soul_calibration 复算。 */
// r32-a1：原来最高档从 0.8 起就是「八成」，0.90 也被读成八成（与 soul_calibration 的
// avg(predicted)=0.90 差一档）。补 0.9 → 「九成」，只加一档、不动其余阈值。
const CONFIDENCE_WORD_STEPS: ReadonlyArray<{ min: number; word: string }> = [
  { min: 0.9, word: "九成" },
  { min: 0.8, word: "八成" },
  { min: 0.65, word: "六成" },
  { min: 0.45, word: "半成" },
  { min: 0.25, word: "三成" },
  { min: 0, word: "一成" },
];

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** 单行化：多行/连续空白压成一行（正文一行一句，不靠换行排版）。 */
export function oneLine(text: string): string {
  return text.replace(/\r\n?/gu, "\n").replace(/\s+/gu, " ").trim();
}

/**
 * 渠道占位名出现在行首（t21 兜底）：旧 facts / 旧 soul_persona 行里有「user 对我的要求：…」。
 *
 * 上游 history.ts 已经不再把占位名当人名，但 soul_persona 是 append-only，旧行不会自己消失；
 * 渲染侧必须再挡一次，否则卡上永远有一行不是人说的话。只换主语，不猜是谁说的。
 */
const PLACEHOLDER_SPEAKER =
  /^(?:dsh[-_])?(?:user|assistant|system|agent|unknown|guest|bot|ai|model|human)[ \u3000]*(?=(?:对我|说|指出|要求|开始|不放心|把判断))/iu;

/** 把行首占位名换成「对方」，并把「用户」改成第二人称；其余文本一个字符都不动。 */
export function speakerSafe(text: string): string {
  return oneLine(text).replace(/用户/gu, "你").replace(PLACEHOLDER_SPEAKER, "对方");
}

/**
 * 模板句去主语第三人称（A1r7，2026-11-23）。
 *
 * 生产生活块原句：「你经历过他把 43 处硬编码收敛到 tools/paths.mjs 统一解析」——
 * 模板已经给了「你经历过」，字段正文又自带一个「他」，同一句里出现两个人称，
 * 读起来像在讲第三个人的履历。这里只做一件事：模板已经用「你」起句时，
 * 把字段正文开头那个多余的「他/她」主语去掉（「他把 X」→「把 X」）。
 *
 * 刻意不动句中的第三人称：那一层无法在不误伤的前提下判指代对象——
 * 「你上次说别替他猜」里的「他」可能指我，也可能指第三方，机器分不出来；
 * 硬改会把关系行的意思改坏。所以只在模板可判的位置动手。
 */
function dropRedundantSubject(rest: string): string {
  // A1r8（2026-11-23）：生产生活块出现「你经历过你把全仓 43 处硬编码收敛到…」——
  // 模板已经给了「你经历过」，字段正文又自带一个「你」，同一句两个主语。
  // 模板起句用第二人称时，正文行首的第二/第三人称主语都要去掉。
  return rest.replace(/^[他她你](?=\s*[把会在是给让说做经历觉得想要能不肯替])/u, "");
}

/**
 * 关系字段的第二人称归一（F3/A2，2026-11-23）。
 *
 * 人物档案里每一栏记的都是「关于你」的事实（称呼/身份/相处/约定/要求），
 * 所以正文里的「他/她」指的就是你。生产卡上因此出现一句两人称：
 * 「我称呼你：同事都叫他「老何」」「相处上，主人授权他自行重启服务」「我们说好：他管发布窗口」。
 *
 * 但句中第三人称不能无条件改：引号里的「她说……」是逐字转述，改了就不是原话了。
 * 所以只在**引号之外**替换，引号内一个字不动。
 */
function secondPersonForYou(rest: string): string {
  const parts = rest.split(/([「『“][^」』”]*[」』”])/u);
  return parts
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/他|她/gu, "你")))
    .join("");
}

/** 引号前面紧跟这些词，说明引号里是**别人说的话**，逐字转述不许改。 */
const SPEECH_VERB = /(?:说|问|喊|叫|答|回|念叨|骂|嘟囔|道)(?:了|过|着)?[：:]?\s*$/u;

/**
 * 性格块用的人称归一（A13，2026-11-24）。
 *
 * 与 secondPersonForYou 的差别只有引号内那一半：那里一律不动，这里**按有没有「说」动词分**。
 * 生产卡上那句 `放弃的是给自己一个「他到底怎么样」的干净结论` 是**她自己起的一个说法**，
 * 不是谁的原话；按「引号内一律保护」处理，卡上就留了一个指向你的「他」，
 * L4.2（第三人称计数 = 0）与打分器 A2 都据此扣分。
 *
 * 反过来 `每次你说「你别问了」` 里的引号是逐字转述，前面一定有「说/问/喊」这类词——
 * 那一半原样保留。判据只认这个机械信号，不猜指代。
 */
function secondPersonForYouNarration(text: string): string {
  const parts = text.split(/([「『“][^」』”]*[」』”])/u);
  return parts
    .map((part, i) => {
      if (i % 2 === 0) return part.replace(/他|她/gu, "你");
      const lead = parts[i - 1] ?? "";
      if (SPEECH_VERB.test(lead)) return part;
      return part.replace(/他|她/gu, "你");
    })
    .join("");
}

/**
 * 关系行主语归一（A2/F3，2026-11-23）。
 *
 * 「我们」块里 relationship 层的观察行是「他派活时不只给目标…」「他把界划得很清楚…」，
 * 而这一块记的是**我和你之间**的事——句首那个「他」指的就是你。生产卡上这块「他」出现 5 次，
 * 读起来像在讲第三个人。
 *
 * 只动**行首主语**，句中一个字符不改：句中第三人称判不出指代对象
 * （「你上次说别替他猜」里的「他」可能是我也可能是第三方），硬改会改坏关系行的意思。
 * 而关系行都带 person_key、进卡前已按在场者过滤，行首那个「他」必然指当前这个人。
 */
function leadSubjectToYou(text: string): string {
  if (!/^[他她]/u.test(text)) return text;
  return text.replace(/^[他她](?=\s*[\u4e00-\u9fa5])/u, "你");
}

/**
 * 断句：只按句末标点切，保留标点；不切分号（分号常连接同一句的两个动作）。
 *
 * P4 补丁（2026-11-23）：引号里的句末标点不是句子边界。设定里写「句尾常常不带标点，或者用「。」「…」「~」「！」」，
 * 按句末标点硬切会切成三段，其中两段是被括注拦腰截断的残片，印在卡上读起来像坏掉的文本。
 * 这里按引号配对把片段重新粘回去：片段内引号不成对就并进下一段，直到配平。
 */
function sentenceFragments(text: string): string[] {
  return text
    .split(/(?<=[。！？!?])|\n/u)
    .map((s) => s.trim())
    .filter((s) => s !== "");
}

function quoteBalanced(text: string): boolean {
  const open = (text.match(/[「『“"]/gu) ?? []).length;
  const close = (text.match(/[」』”"]/gu) ?? []).length;
  return open === close;
}

export function sentences(text: string): string[] {
  const t = text.replace(/\r\n?/gu, "\n").trim();
  if (t === "") return [];
  const out: string[] = [];
  let buffer = "";
  for (const frag of sentenceFragments(t)) {
    buffer = buffer === "" ? frag : `${buffer}${frag}`;
    if (quoteBalanced(buffer)) {
      out.push(buffer);
      buffer = "";
    }
  }
  if (buffer !== "") out.push(buffer);
  return out;
}


/**
 * C2（2026-11-23）：声明层的一句话常常是排比长句——「我说话直陈、少铺垫……也不替自己表功」，
 * 一次 55 字，读出来像自我评价报告，不像一个人在说话。卡上要的是「他怎么说」的规格，
 * 不是他对自己语体的完整论述：超过 40 字（中文口语一句的上限）就只留首句，仍超就在第一个
 * 分句处断开——「我说话直陈、少铺垫」这种开场正好把态度说完。原文仍在设定里，warnings 记一句。
 */
/**
 * P4（2026-11-23）：断句残片。sentences() 只按句末标点切，遇到引号里的「。」会把一句话拦腰截断：
 * 「句尾常常不带标点，或者用「。」或者「……」」切成「句尾常常不带标点，或者用「。」
 * 和「或者「……」。残片印在卡上不是「他说话短」，是「这张卡坏了」——读卡人看到的是半句引号。
 * 判据只看两个确定信号：① 太短（≤6 字，装不下一句话）；② 引号不成对（被括注切断）。
 */
function isBrokenFragment(text: string): boolean {
  const t = oneLine(text);
  if (t === "") return true;
  if (t.length <= 6) return true;
  const open = (t.match(/[「『“"]/gu) ?? []).length;
  const close = (t.match(/[」』”"]/gu) ?? []).length;
  return open !== close;
}

export function gistInto(text: string, limit: number, warnings: string[], label: string): string {
  const line = oneLine(text);
  if (line.length <= limit) return line;
  // P5：多句拼接（锚卡的「她是谁」「关系」段是若干句接起来的）要按句累积——
  // 只留首句会让「大肥鱼。」这种名字行把整段吞掉，卡面就只剩一个名字。
  const parts = sentences(line).map((s) => oneLine(s)).filter((s) => s !== "");
  let out = "";
  if (parts.length > 1) {
    for (const part of parts) {
      if (out !== "" && out.length + part.length > limit) break;
      out += part;
    }
  }
  if (out === "") out = parts[0] ?? line;
  if (out.length > limit) {
    // 按分句累积到上限，而不是在第一个逗号处一刀切：一刀切会把
    // 「我说话直陈、少铺垫，习惯先把界限…」切成「我说话直陈」这种残句，
    // 比原句更难读。累积到装满为止，既短又还是人话。
    const clauses = out.split(/(?<=[，、：；,])/u).filter((c) => c !== "");
    let acc = "";
    for (const clause of clauses) {
      if (acc !== "" && acc.length + clause.length > limit) break;
      acc += clause;
      if (acc.length >= limit) break;
    }
    out = acc.trim() === "" ? out : acc.trim();
  }
  if (out.length > limit) out = out.slice(0, limit);
  warnings.push(`${label}_condensed:这一句超过 ${limit} 字，卡上只留${out.length < line.length ? "前半句" : "首句"}（原文仍在设定里）`);
  return out;
}

/** 「身份：生产人物档案链路的拍板决策人」→ { field: "身份", rest: "…" }；没有字段前缀返回 null。 */
function splitField(line: string): { field: string; rest: string } | null {
  const m = /^([^：:]{1,8})[：:]\s*(.+)$/u.exec(oneLine(line));
  if (!m) return null;
  const field = (m[1] ?? "").trim();
  const rest = (m[2] ?? "").trim();
  if (field === "" || rest === "") return null;
  return { field, rest };
}

function uniqLines(lines: ReadonlyArray<CardV13Line>): CardV13Line[] {
  const out: CardV13Line[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const text = oneLine(line.text);
    if (text === "" || seen.has(text)) continue;
    seen.add(text);
    out.push({ text, ...(line.evidenceIds?.length ? { evidenceIds: line.evidenceIds } : {}) });
  }
  return out;
}

function evidenceOf(lineEvidence: ReadonlyArray<ReadonlyArray<string>>): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const perLine of lineEvidence) {
    for (const id of perLine) {
      if (seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
  }
  return ids.slice(0, 8);
}

/**
 * 一个域的校准读数。计数与均值都从原始行算：卡面上每个数字（几次成功/几次没成/
 * 报得差多少）都必须能被 soul_calibration 复算，不能由调用方先算好再喂一句结论。
 */
interface DomainCalibrationView {
  domain: string;
  /** 可算误差的样本数（unknown 不算）。 */
  samples: number;
  success: number;
  fail: number;
  partial: number;
  unknown: number;
  meanPredicted: number;
  /** 正 = 报得比实际高（过度自信）。 */
  bias: number;
  mae: number;
  eventIds: string[];
}

function calibrationViews(rows: ReadonlyArray<SoulCalibrationRow>): DomainCalibrationView[] {
  const byDomain = new Map<
    string,
    {
      predicted: number[];
      actual: number[];
      success: number;
      fail: number;
      partial: number;
      unknown: number;
      ids: string[];
    }
  >();
  for (const row of rows) {
    const domain = oneLine(String(row.domain ?? "")) || "通用";
    const bucket =
      byDomain.get(domain) ??
      { predicted: [], actual: [], success: 0, fail: 0, partial: 0, unknown: 0, ids: [] };
    if (row.actual_outcome === "success") bucket.success += 1;
    else if (row.actual_outcome === "fail") bucket.fail += 1;
    else if (row.actual_outcome === "partial") bucket.partial += 1;
    else bucket.unknown += 1;
    const actual = outcomeScore(row.actual_outcome);
    const predicted = Number(row.predicted_confidence);
    if (actual !== null && Number.isFinite(predicted)) {
      bucket.predicted.push(Math.min(1, Math.max(0, predicted)));
      bucket.actual.push(actual);
    }
    if (row.event_id) bucket.ids.push(row.event_id);
    byDomain.set(domain, bucket);
  }
  const out: DomainCalibrationView[] = [];
  for (const [domain, bucket] of byDomain) {
    const n = bucket.predicted.length;
    let meanPredicted = 0;
    let bias = 0;
    let mae = 0;
    if (n > 0) {
      let sumPredicted = 0;
      let sumActual = 0;
      let sumAbs = 0;
      for (let i = 0; i < n; i += 1) {
        const diff = bucket.predicted[i] - bucket.actual[i];
        sumPredicted += bucket.predicted[i];
        sumActual += bucket.actual[i];
        sumAbs += Math.abs(diff);
      }
      // R32：668 个 0.9 顺序累加得 601.1999999999924，除下来 0.8999999999999887，
      // 直接和 0.9 档比会掉回「八成」（生产实测）。取档是有语义的十分位读法，先按 1e-4 归整。
      meanPredicted = Math.round((sumPredicted / n) * 10000) / 10000;
      bias = Math.round(((sumPredicted - sumActual) / n) * 10000) / 10000;
      mae = sumAbs / n;
    }
    out.push({
      domain,
      samples: n,
      success: bucket.success,
      fail: bucket.fail,
      partial: bucket.partial,
      unknown: bucket.unknown,
      meanPredicted,
      bias,
      mae,
      eventIds: bucket.ids.slice(0, 3),
    });
  }
  // 样本多的域先写；同一样本数按域名排，保证同一批行两次渲染顺序一致。
  out.sort((a, b) => b.samples - a.samples || (a.domain < b.domain ? -1 : a.domain > b.domain ? 1 : 0));
  return out;
}

/** meanPredicted → 档位词；不留小数字，但档位边界写死，便于复核。 */
function confidenceWord(meanPredicted: number): string {
  for (const step of CONFIDENCE_WORD_STEPS) {
    if (meanPredicted >= step.min) return step.word;
  }
  return "一成";
}

/** 一个域一句：把握档位 + 实际结果计数；偏差够大才补一句「报高了/报低了」。 */
function calibrationLine(view: DomainCalibrationView): string {
  if (view.samples === 0) {
    return `在${view.domain}上，我报过 ${view.unknown} 次把握，还没验过。`;
  }
  const outcomes: string[] = [];
  if (view.success > 0) outcomes.push(`成了 ${view.success} 次`);
  if (view.fail > 0) outcomes.push(`没成 ${view.fail} 次`);
  if (view.partial > 0) outcomes.push(`${view.partial} 次只算一半`);
  const detail = outcomes.length > 0 ? outcomes.join("、") : `记了 ${view.samples} 次`;
  let text = `在${view.domain}上，我给自己${confidenceWord(view.meanPredicted)}把握，${view.samples} 次里${detail}。`;
  if (view.samples >= 2 && view.bias >= 0.2) text += `报得比实际高约 ${view.bias.toFixed(2)}。`;
  else if (view.samples >= 2 && view.bias <= -0.2) text += `报得比实际低约 ${Math.abs(view.bias).toFixed(2)}。`;
  return text;
}

/**
 * 校准句（导出给通道 B 的 turn 复用）：只给有数据的域，最多 `maxDomains` 个；
 * 没有任何校准行返回空数组——调用方据此整块省略，不补「暂无校准」这种占位。
 */
export function calibrationLinesFromRows(
  rows: ReadonlyArray<SoulCalibrationRow>,
  opts: { maxDomains?: number; warnings?: string[]; minSamples?: number } = {},
): CardV13Line[] {
  if (rows.length === 0) return [];
  // 2026-11-23：最小样本门槛。生产实测 1 次样本也上卡（「在gitlab_manage_projects上，
  // 我给自己九成把握，1 次里没成 1 次。」），那不是认识，是把一次意外当成了规律。
  // 门槛以下的域直接不出句，只留一条体温计告警。
  const minSamples = opts.minSamples ?? CARD_V13_CALIBRATION_MIN_SAMPLES;
  const allViews = calibrationViews(rows);
  const views = allViews.filter((view) => view.samples >= minSamples);
  if (views.length < allViews.length) {
    const dropped = allViews
      .filter((view) => view.samples < minSamples)
      .map((view) => `${view.domain}（${view.samples} 次）`)
      .slice(0, 3);
    opts.warnings?.push(
      `calibration_samples_low:样本少于 ${minSamples} 次的域不说把握（${dropped.join("／")}）`,
    );
  }
  if (views.length === 0) return [];
  const max = opts.maxDomains ?? CARD_V13_CALIBRATION_MAX_DOMAINS;
  if (views.length > max) {
    opts.warnings?.push(`calibration_domains_truncated:校准只写前 ${max} 个域`);
  }
  return views.slice(0, max).map((view) => {
    const line: CardV13Line = { text: speakerSafe(calibrationLine(view)) };
    if (view.eventIds.length > 0) line.evidenceIds = view.eventIds;
    return line;
  });
}

/** 校准把「记得」块的 confidence 往下拉：MAE 越小越可信；没验过（samples=0）只算 low。 */
function calibrationConfidence(rows: ReadonlyArray<SoulCalibrationRow>): CardV13Confidence | null {
  if (rows.length === 0) return null;
  const views = calibrationViews(rows);
  let samples = 0;
  let absSum = 0;
  for (const view of views) {
    samples += view.samples;
    absSum += view.mae * view.samples;
  }
  if (samples === 0) return "low";
  const mae = absSum / samples;
  if (samples >= 2 && mae <= 0.15) return "high";
  if (mae <= 0.35) return "medium";
  return "low";
}

/**
 * 单块裁剪：先丢受保护行之前的尾行，仍超就截最后一条非保护行；红线一行不丢。
 * 每次裁剪都留 `truncated:<块名>`，不静默削。
 */
interface CappedBlockLines {
  texts: string[];
  /** 保留下来的行在入参数组里的下标，与 texts 一一对应（裁剪只丢整行或截末行，不重排）。 */
  keptIndices: number[];
}

function capBlockLines(
  lines: string[],
  max: number,
  title: string,
  warnings: string[],
  protectedTail = 0,
): CappedBlockLines {
  const out = [...lines];
  const kept = lines.map((_, i) => i);
  // 预算总闸关闭时整块原样返回：单块上限仍在 CARD_V13_BLOCK_MAX_CHARS 里可读，但不再据此砍行。
  if (!CARD_V13_BUDGET_ENFORCED) return { texts: out, keptIndices: kept };
  const size = (): number => out.join("\n").length;
  // A1r4（2026-11-23）：过去每丢一行就 push 一次同一条 warning（生产实测重复 4-6 次），
  // 且不点名丢了什么。改成循环外一次性 push，并把被丢的行首写进去。
  const dropped: string[] = [];
  while (size() > max && out.length > protectedTail + 1) {
    const at = out.length - 1 - protectedTail;
    const gone = out[at];
    if (typeof gone === "string") dropped.push(gone.slice(0, 12));
    out.splice(at, 1);
    kept.splice(kept.length - 1 - protectedTail, 1);
  }
  if (dropped.length > 0) {
    warnings.push(`truncated:${title}（超过单块上限 ${max} 字，丢掉了 ${dropped.length} 行：${dropped.join("／")}…）`);
  }
  if (size() > max) {
    const idx = out.length - 1 - protectedTail;
    const line = idx >= 0 ? out[idx] : undefined;
    if (typeof line === "string" && line !== "") {
      const keep = Math.max(0, line.length - (size() - max) - 1);
      out[idx] = `${line.slice(0, keep).trimEnd()}…`;
      warnings.push(`truncated:${title}（单行超过 ${max} 字，已截断）`);
    }
  }
  return { texts: out, keptIndices: kept };
}

function blockOf(
  id: CardV13BlockKey,
  lines: CardV13Line[],
  warnings: string[],
  protectedTail = 0,
  sourceOverride?: { source?: CardV13Source; confidence?: CardV13Confidence },
  // A1r4 挤压通路二：允许个别块用自己的上限（目前只有生活块 320），缺省仍查 CARD_V13_BLOCK_MAX_CHARS。
  maxCharsOverride?: number,
): BuiltV13Block | null {
  const clean = uniqLines(lines);
  if (clean.length === 0) return null;
  const title = CARD_V13_BLOCK_TITLES[id];
  const capped = capBlockLines(
    clean.map((l) => l.text),
    maxCharsOverride ?? CARD_V13_BLOCK_MAX_CHARS[id],
    title,
    warnings,
    protectedTail,
  );
  if (capped.texts.length === 0) return null;
  const keptLines = capped.keptIndices
    .map((i) => clean[i])
    .filter((line): line is CardV13Line => line !== undefined);
  const lineEvidence = keptLines.map((line) => line.evidenceIds ?? []);
  const source = sourceOverride?.source ?? DECLARED_BLOCK_SOURCE[id] ?? "observed";
  return {
    id,
    lines: capped.texts,
    source,
    confidence: sourceOverride?.confidence ?? confidenceFromData(source, lineEvidence),
    evidenceIds: evidenceOf(lineEvidence),
    lineEvidence,
    warnings,
    protectedTail: Math.min(protectedTail, capped.texts.length),
  };
}

function firstLookBlock(input: SoulCardV13Input, warnings: string[]): BuiltV13Block | null {
  const lines: CardV13Line[] = [];
  const name = oneLine(input.profile.name ?? "");
  if (name === "") {
    // A1r7（2026-11-23）：名字为空过去把「（未命名）」当正文推进身份段——卡的第一行是个占位符，
    // 读卡的人先读到「这个人没有名字」，再读到一整段准则，人格感从第一行就塌了。
    // 现在不渲染占位符：这一块要么只剩自述/使命，要么整块为空（blockOf 返回 null）。
    warnings.push("名称为空：声明层没有给 name，卡上不给名字行（不渲染「（未命名）」占位），不从对话里推断");
  } else {
    lines.push({ text: name });
  }
  // 载体面 H1：形象紧跟名字。读卡的人先看见「长什么样」，再看见「是个怎样的人」。
  const appearance = oneLine(input.profile.appearance ?? "");
  if (appearance !== "") lines.push({ text: appearance });
  const image = sentences(input.profile.selfImage ?? "");
  const selfLine = image[0];
  if (selfLine) lines.push({ text: selfLine });
  const purpose = oneLine(input.profile.purpose ?? "");
  if (purpose !== "") lines.push({ text: purpose });
  return blockOf("firstLook", lines, warnings);
}

/**
 * 生活：声明层 selfImage 从第二句起（第一句归「第一眼」），再补 human 层的
 * 喜好/近况/经历/雷点——这些是「他过的日子」，不是关系状态，放这里才不会在 v13 里丢。
 * 都没有就整块省略；source 跟着实际取材走（只有 human 行时是 observed）。
 */
// L4.4（2026-11-23）：近况/经历两栏讲的是「你最近怎么样、你经历过什么」，那是对方的日子，
// 不是她自己的日子。它们过去套着「你最近…／你经历过…」印在生活块里，读卡的人会以为
// 那是她的经历——生活块本该只写她自己在过什么日子（载体 + 喜欢/受不了/平常在干什么）。
// 这两栏改由「我们」块承载（US_FIELD_TEMPLATES），生活块不再接管。
const LIFE_FIELD_TEMPLATES: Record<string, (rest: string) => string> = {
  喜欢: (rest) => `你喜欢${rest}`,
  雷点: (rest) => `你受不了${rest}`,
  反感: (rest) => `你反感${rest}`,
  // P6（2026-11-25）：字段名本身以「说话」开头时，值也常以「说话」起（生产实测
  // 「说话方式：说话爱用「哈哈」「嘿嘿」这类语气词」），照套模板会印成「你说话说话爱用…」。
  // 模板自带的半句已经说明了这是说话方式，值开头的重复词删掉。
  说话方式: (rest) => `你说话${rest.replace(/^说话/u, "")}`,
};

/**
 * 字段时效序：近况 > 经历 > 其余（同类保持传入顺序）。
 * A4r4 返工（2026-11-23）：一度把「约定」也放进生活块，结果同一行在两个块各渲染一次
 * （生活「我们说好…」+ 我们「我们说好：…」），默认输出改变、金样逐字节比对当场打红。
 * 「约定」本来就由「我们」块拥有（US_FIELD_TEMPLATES 有它），生活块不重复接管。
 */
const HUMAN_FIELD_PRIORITY: Record<string, number> = { 近况: 0, 经历: 1 };

/**
 * 生活块的单独上限（其余块仍走 CARD_V13_BLOCK_MAX_CHARS）。
 * A1r4 挤压通路二（2026-11-23）：260 字只够两句半中文，human 两行（每行 40-60 字）就吃掉一半，
 * 声明层的自我描述续句必被截并报 truncated。生活块本来就要「两行现行事实 + 一句自述」，
 * 与其靠截断分配，不如给这一块单独上限。
 * P2（2026-11-23）：320 → 420。多出来的是她自己的生活三行（喜欢/受不了/平常在干什么），
 * 载体两行 + 生活三行 + human 三行的最小完整形态已经超过 320；整卡 2480 → 2580、
 * 身份段 1000 → 1200 同步抬高，单块上限之和仍要 ≤ 整卡硬顶减标题开销。
 */
const LIFE_BLOCK_MAX_CHARS = 420;

function lifeBlock(input: SoulCardV13Input, warnings: string[]): BuiltV13Block | null {
  const image = sentences(input.profile.selfImage ?? "");
  const declared: CardV13Line[] = image.slice(1).map((text) => ({ text }));
  // A4r4 缺陷 A（2026-11-23）：过去先模板化再对模板化后的文本调 splitField 取 field，而模板出的是
  // 「你最近…」这种没有冒号的句子，splitField 恒返回 null → rank 恒 9 → 排序退化成传入顺序，
  // 生产九版生活块于是只剩「你经历过…／你说话…」，写回账本里唯一的 focus（近况）一次都没进卡。
  // 现在 field 在进数组时就带上，模板化只是渲染、不再参与解析。
  // A4r4 缺陷 B：promise（约定）过去因模板表缺这一项被 continue 掉，约定永远进不了生活块。
  // 载体面 H2/H3：常驻场景与随身物排在最前——它们是「他过的日子」的第一层，
  // 也是卡上唯一不带判断词、只写东西的行。没有这两栏时这块的形态与从前逐字一致。
  const carrier: CardV13Line[] = [];
  // 设定层是给人填的，「在办公室里」「身上总带着…」这类自带介词/主语的写法很常见，
  // 直接套模板会得到「我常在在办公室里」「身上常带着身上总带着…」。只削掉与模板重叠的前缀，
  // 不改动设定里的其他任何字。
  // P4（2026-11-23）：人写这两栏时常常自带谓语，模板只该补「我」这一层主语，不该再叠一个谓语。
  // 生产实测大肥鱼卡面印成「我常在多半在手机上」「身上常带着手机不离手，表情包攒了一大堆」——
  // 前一句是同一个介词说两遍，后一句是「带着不离手」这种不通的话。
  // 判据分两步，只削与模板重叠的那一段，不动设定里的其他字：
  //   ① 先剥掉模板自带的前缀（在／多半在／身上总带着…）；
  //   ② 剥完若短语本身仍带完整谓语（不离手／在手边／揣在），它已经是一句完整的话，原样印；
  //      否则才套模板（我常在 X／身上常带着 X）。
  // 这样「在办公室里」「身上总带着一支旧钢笔」仍走原路径，「手机不离手」不会被套成「带着不离手」。
  const HABITAT_PREFIX = /^(?:多半|大多|大部分时候|一般|平时|通常|经常|总是|总)?在/u;
  const habitat = oneLine(input.profile.habitat ?? "").replace(HABITAT_PREFIX, "");
  if (habitat !== "") carrier.push({ text: `我常在${habitat}` });
  const BELONGINGS_PREFIX = /^(?:身上|随身)?(?:常|总)?带着/u;
  const BELONGINGS_OWN_VERB = /(?:不离手|在手边|揣在|挂在|收在)/u;
  const belongings = oneLine(input.profile.belongings ?? "").replace(BELONGINGS_PREFIX, "");
  if (belongings !== "") {
    carrier.push({ text: BELONGINGS_OWN_VERB.test(belongings) ? belongings : `身上常带着${belongings}` });
  }
  // P2（2026-11-23）：她自己的生活。载体两行只写「什么地方、带着什么」，
  // 不足以让她在追问时真的有自己的答案——「你想吃什么」若卡上没有一行偏好，
  // 模型只能按语体演，演出来的是通用可爱，不是她。
  // 这三行是设定层（declared）而不是 human 层：human 层是「她观察到用户的事」，
  // 这里写的是「她自己是什么口味」，两者不能混在一个来源里。
  // 模板只补「我」这一层主语，设定里的谓语不动；重复前缀先剥，
  // 免得人填「最喜欢白米饭」印成「我最喜欢最喜欢白米饭」。
  // P2（2026-11-24）：设定栏为空时才回落到观察层（soul_agent_life）。
  // 回落只发生在「这一栏本来没有内容」的情况下——两处都有时设定优先，
  // 因为设定是人填的、观察是模型从原话里归纳的，两者口径打架时不该让推断盖过本人。
  // 观察行只取一条（读面已按 confidence 高→低排），多取的会挤掉载体与现行事实。
  const observed = input.profile.lifeObserved ?? {};
  const firstObserved = (arr: ReadonlyArray<string> | undefined): string => {
    for (const raw of arr ?? []) {
      const text = oneLine(raw);
      if (text !== "") return text;
    }
    return "";
  };
  const lifeDeclared: CardV13Line[] = [];
  const likeText =
    oneLine(input.profile.likes ?? "").replace(/^(?:我)?(?:最)?(?:喜欢|爱吃|爱)/u, "") ||
    firstObserved(observed.likes).replace(/^(?:我)?(?:最)?(?:喜欢|爱吃|爱)/u, "");
  if (likeText !== "") lifeDeclared.push({ text: `我最喜欢${likeText}` });
  const dislikeText =
    oneLine(input.profile.dislikes ?? "").replace(/^(?:我)?(?:最)?(?:受不了|讨厌|嫌弃)/u, "") ||
    firstObserved(observed.dislikes).replace(/^(?:我)?(?:最)?(?:受不了|讨厌|嫌弃)/u, "");
  if (dislikeText !== "") lifeDeclared.push({ text: `我受不了${dislikeText}` });
  const routineText =
    oneLine(input.profile.routine ?? "").replace(/^(?:我)?(?:平常|平时|一般时候?|经常)/u, "") ||
    firstObserved(observed.routine).replace(/^(?:我)?(?:平常|平时|一般时候?|经常)/u, "");
  if (routineText !== "") lifeDeclared.push({ text: `我平常${routineText}` });
  // P6（2026-11-25）：第四行「我这两天在…」——她正在过的日子。
  // 这一行只从观察层来（没有对应的设定栏）：routine 是「我一直这样」，doings 是「我这两天」，
  // 前者是不动的属性、后者会过期，卡上必须分开印，否则「她手上正忙着什么」永远问不出来。
  const doingRaw = firstObserved(observed.doings).replace(/^(?:我)?(?:这两天|最近|这几天|刚|正在)/u, "");
  // P6：抽出来的日子有两种形态——正在做的（「在把补丁一处一处对完」）与已经收尾的
  // （「P5 三层已经做完了，代码测试部署都覆盖了」）。套同一个「我这两天在…」会把后者
  // 印成「我这两天在P5 三层已经做完了」，读起来像没说完。收尾的那种去掉「在」。
  // 收尾的那种不加「在」，也不再套「我这两天」（「我这两天P5 三层已经做完了」缺个谓语），
  // 它本身就是一句完整的近况，原样成句。
  // 判据不锚行尾：生产那句是「P5 三层已经做完了，代码测试部署都覆盖了」，收尾标记在句中。
  const doingOngoing = !/(?:做完了|已完成|已经做完|完事了|收尾了|弄完了)/u.test(doingRaw);
  if (doingRaw !== "") lifeDeclared.push({ text: doingOngoing ? `我这两天在${doingRaw}` : doingRaw });
  const human: Array<{ line: CardV13Line; rank: number; index: number; field: string }> = [];
  const unmapped: string[] = [];
  for (const line of input.lines?.human ?? []) {
    const parsed = splitField(line.text);
    if (!parsed) continue;
    const template = LIFE_FIELD_TEMPLATES[parsed.field];
    if (!template) {
      // 「我们」块拥有的字段（身份/相处/约定/要求）不是被丢，是在另一个块渲染，不报。
      if (US_FIELD_TEMPLATES[parsed.field] !== undefined) continue;
      // A1r4（2026-11-23）：模板未命中的字段过去被 continue 静默丢，生产「称呼：代号 q4-orchestration」
      // 整行消失、warnings 里零痕迹。这里留名，让人看得见「这一栏没进卡、原因是模板表里没有它」。
      unmapped.push(parsed.field);
      continue;
    }
    human.push({
      line: {
        text: template(dropRedundantSubject(secondPersonForYou(parsed.rest))),
        ...(line.evidenceIds?.length ? { evidenceIds: line.evidenceIds } : {}),
      },
      rank: HUMAN_FIELD_PRIORITY[parsed.field] ?? 9,
      index: human.length,
      field: parsed.field,
    });
  }
  // A4r3 环5（2026-11-22）：过去 human 只按「证据条数 → 权重 → 最近」取前 2 条，
  // 而排序里 focus（近况，TTL 7 天）常只有 1 条证据、稳定排到第 6 位——「他最近怎么样」
  // 这条最该进 prompt 的行被 story/promise 挤掉，写回账本与下一轮进提示词之间等于没通路。
  // 这里在截断之前先按字段的时效排：近况 > 经历 > 约定 > 其余（同类仍保持传入顺序）。
  const rankedRows = human.sort((a, b) => a.rank - b.rank || a.index - b.index);
  const ranked = rankedRows.map((x) => x.line);
  if (unmapped.length > 0) {
    warnings.push(`human_field_unmapped:生活块没有这些字段的模板，整行没有进卡（${[...new Set(unmapped)].sort().join("、")}）`);
  }
  // A1r4 挤压通路一（2026-11-23）：过去 declared 排在 human 之前，声明层的自我描述一多（n≥5 句、每句约 60 字），
  // 就把 260 字预算吃光，近况/经历整条被挤掉且 warning 只说「丢掉后几行」不点名。现在先放按字段时效排出来的
  // human 两行（这是一栏一值的现行事实），declared 排在其后参与裁剪——声明层多的时候先丢它自己的续句。
  // A1r5（2026-11-23）：这里只收 2 行，而命中了模板、却因为字段排序进不了前两位的行过去是**静默消失**
  // （不算 unmapped —— 它有模板，只是被截掉），生产实测「说话方式：不采信回执…」「喜欢：…」两行在卡上零痕迹、
  // warnings 一条都不报。截断本身是有意的（一栏一值的现行事实只留两条），缺的是留名。
  // A1r7（2026-11-23）：2 行改 3 行。生产实测这一块只用掉 320 上限里的 38 字，缺的不是字数是位置：
  // 近况（TTL 7 天）+ 经历 两条一占，真正稳定的「喜欢」「说话方式」永远排不进来（warnings 里
  // life_field_overflow 连续多版点名这两栏）。3 行让「现行事实 + 一条稳定偏好」同时在场。
  const overflowFields = rankedRows.slice(3).map((x) => x.field);
  if (overflowFields.length > 0) {
    warnings.push(
      `life_field_overflow:生活块只收 3 行现行事实，按字段时效切掉了这些行（${[...new Set(overflowFields)].sort().join("、")}）`,
    );
  }
  const lines = [...carrier, ...lifeDeclared, ...ranked.slice(0, 3), ...declared];
  if (lines.length === 0) return null;
  const override =
    declared.length === 0 && carrier.length === 0 && lifeDeclared.length === 0
      ? { source: "observed" as const }
      : undefined;
  // A1r4 挤压通路二（2026-11-23）：260 字只够两句半中文，human 两行（每行约 40-60 字）就吃掉一半，
  // 声明层的自我描述续句必被截并报 truncated。生活块是「他过的日子」，本来就要两行现行事实 + 一句自述，
  // 与其靠截断分配，不如把这一块的上限提到 320（仍受整卡 2480 与身份段 1000 两道总闸约束）。
  return blockOf("life", lines, warnings, 0, override, LIFE_BLOCK_MAX_CHARS);
}

/**
 * 性格：行为锚。取 identity/values/voice 层的原句（它们本身就是「被指出错时，我先认……」的形状），
 * 只做两件事：把「我站在「X」这边：Y」改写成一句行为锚；丢掉「用户……」这类关系流水账。
 * 标签数值不进正文（spec §5：不拿标签凑锚；不足五条宁可三条）。
 */
function characterBlock(input: SoulCardV13Input, warnings: string[]): BuiltV13Block | null {
  // A1（2026-11-20 复核）：过去按 identity → values → voice 顺序拼一条流、满 5 行就 break，
  // 生产里 identity 有 21 条，前 5 行全被它占满，values（含唯一 active 行）与 voice 永远轮不到，
  // 「八层人格」在卡面实际只剩六层。改成三组轮流各取一行：层内仍按原顺序，层间保证每层都有位。
  const groups: CardV13Line[][] = [
    input.lines?.identity ?? [],
    input.lines?.values ?? [],
    input.lines?.voice ?? [],
  ];
  const anchors: CardV13Line[] = [];
  const cursor = groups.map(() => 0);
  const accepted = groups.map(() => 0);
  let progressed = true;
  while (anchors.length < 5 && progressed) {
    progressed = false;
    for (let g = 0; g < groups.length && anchors.length < 5; g += 1) {
      const group = groups[g] ?? [];
      while (cursor[g]! < group.length) {
        const line = group[cursor[g]!]!;
        cursor[g] = cursor[g]! + 1;
        let text = oneLine(line.text);
        // A2r1（2026-11-23）：性格块记的是「我」的事，句中的「他/她」就是正在跟我说话的你
        // （「也不编一条看起来能走的说法让他继续等」）。引号内的逐字转述不动，只改引号之外。
        // 生活块不这样处理：那里会出现第三方（「她已独立带队」），机器分不出指代。
        text = secondPersonForYouNarration(text);
        // A1（2026-11-20 复核）：生产 20 条该形状的行全部写「这一边」，旧正则只认「这边」，
        // 命中 0/20，于是 66/66 张卡把处置性长句原样注入（注释说会改写成行为锚，实测从未改写）。
        const stance = /^我站在「(.+?)」(?:这)?一边[：:]\s*/u.exec(text) ?? /^我站在「(.+?)」这边[：:]\s*/u.exec(text);
        if (stance) {
          const subject = stance[1] ?? "";
          const rest = text.slice(stance[0].length).trim();
          if (subject === "" || rest === "") continue;
          text = `我把「${subject}」当成底线：${rest}`;
        } else if (/^我站在.+边$/u.test(text)) {
          // 没有后半句的「我站在……这边」是总结句，spec §12 禁它当独立行，直接丢。
          continue;
        }
        // 「用户…」是关系流水账；行首是渠道占位名（user/assistant…）同样不算性格锚——主语都不是人。
        if (text.includes("用户") || PLACEHOLDER_SPEAKER.test(text)) continue;
        anchors.push({ text, ...(line.evidenceIds?.length ? { evidenceIds: line.evidenceIds } : {}) });
        accepted[g] = accepted[g]! + 1;
        progressed = true;
        break;
      }
    }
  }
  // A1r4（2026-11-23）：某一层有候选行、却一行都没进「性格」时，过去卡面与 warnings 都零痕迹——
  // 生产 values 层 17 行（唯一 active 行带 validTo 被取代）与 voice 层同样静默消失，
  // 表现与「这层本来就没内容」完全同形。这里按层留名，带候选行数，让卡自己说明白谁被挡下。
  const LAYER_NAMES = ["identity", "values", "voice"] as const;
  const starved: string[] = [];
  for (let g = 0; g < groups.length; g += 1) {
    const rows = groups[g] ?? [];
    if (rows.length > 0 && accepted[g] === 0) starved.push(`${LAYER_NAMES[g]}(rows=${rows.length})`);
  }
  if (starved.length > 0) {
    warnings.push(`character_layer_starved:这些层有候选行但一条都没进「性格」块（${starved.join("、")}）`);
  }
  // B1/B4（2026-11-23）：事件层聚出来的反应规则。「被追责的时候，我先说清改到哪一步。」
  // 与上面几条的区别：那几条是「我做过什么」，这几条是「同样的事再来一次我还这么应」——
  // 一个能被下一轮直接照做，一个只能被读到。所以排在锚之后、标签之前。
  for (const reaction of input.reactions ?? []) {
    const when = oneLine(reaction.when);
    const then = oneLine(reaction.then);
    if (when === "" || then === "") continue;
    // 情形短语不都以「被」开头（「要我拍板」「你我意见分岔」），而「的时候」前面的条件词
    // 决定了这句话读起来是不是「一类情形」：加「每当」的是周期，不加的是那一次。
    // 判据测的是同一个东西（条件从句 + 动作），所以这里统一成条件句，而不是让短语自生自灭。
    const lead = /^[被当]/u.test(when) ? when : `每当${when}`;
    anchors.push({
      text: `${lead}的时候，我${then}。`,
      ...(reaction.evidenceIds && reaction.evidenceIds.length > 0 ? { evidenceIds: reaction.evidenceIds } : {}),
    });
  }
  // E3/E4：五条行为锚之后再补标签两行（底子 / 例外）。放在锚之后而不是之前：
  // 锚是「他做过什么」，标签是「他身上一贯怎样」，具体的事该先被读到。
  anchors.push(...traitLines(input, warnings));
  return blockOf("character", anchors, warnings);
}

/**
 * 说话：这块只放她自己怎么说——声明层 voice 原句（本人写的说话方式）与它的原话证物，
 * 没有声明时才退到观察层原句，全空整块省略。
 *
 * P6（2026-11-25）：六轴翻译层那一行（「我说话是这样：…」）整层撤出。
 * 那行由数值推出、被标成 derived，却排在本人原话之后当规格用；更麻烦的是它把
 * 「怎么说话」写死了，而她真实的说话方式在 soul_persona 的 voice 层里本来就有原句。
 * 两套「怎么说」并排时，模型跟的是被规定的那句。
 */
/**
 * voice 行的逐字原话 → 卡行（2026-11-23）：
 * 「我说话短」是形容词，「「这条我不认」」才是语体证物。抽取契约（worker.ts:569）要求 voice
 * 必须带 2 条逐字 few-shot、闸门（gates.ts:501）逐字校验过，落库在 soul_persona.meta.fewShot
 * （persona.ts:115）——但装配卡那一行（card-service.ts 的 cardLinesFromItems().map(line)）
 * 把条目压成 string[]，meta 在类型上就丢了，于是卡上从来出现过一条原话。
 * 现在把原话作为独立卡行、紧跟在它所属的那句总述之后；去重仍走 blockOf 的 uniqLines。
 */

/**
 * E3/E4（2026-11-23）：特质标签第一次进正文。
 *
 * 标签是「底子」这一层唯一的证物来源：soul_trait_label 里准入过的两行（先验后报 evidence 4、
 * 先报后收 evidence 3）带 gloss，是从真实失误里提炼的，可上一版卡一个字都没用过——
 * 卡上只有一句六轴口径「我说话是这样：…」，读起来像参数，不像一个人有的毛病和底线。
 *
 * 这里只落两行、且只在有 gloss 时落：
 *  · 方向朝正的那条写成「底子上，我…」——稳定层（E3）；
 *  · 方向朝负的那条写成「但也有例外：…」——反例互检（E4），
 *    它存在的意义就是让读卡的人知道这条底子会被他自己破掉，而不是一条永不失效的承诺。
 * 没有标签、或标签没写 gloss 时什么都不写：宁可卡上少一句，也不拿标签名硬凑一句形容。
 */
const TRAIT_LINE_MAX_CHARS = 46;

function traitLines(input: SoulCardV13Input, warnings: string[]): CardV13Line[] {
  const withGloss = (input.traitEvidence ?? input.labels ?? [])
    .map((label) => ({ ...label, gloss: oneLine(label.gloss ?? "") }))
    .filter((label) => label.gloss !== "");
  if (withGloss.length === 0) return [];
  // 方向向量在投影层是 AxisVector（对象），种子/测试里可能是数组：两种都认，缺省算 0。
  const pole = (direction: Record<string, number> | ReadonlyArray<number> | undefined): number => {
    if (direction === undefined) return 0;
    const values = Array.isArray(direction) ? direction : Object.values(direction);
    return values.reduce((sum, value) => sum + value, 0);
  };
  const byAct = [...withGloss].sort((a, b) => b.act - a.act);
  const positive = byAct.find((label) => pole(label.direction) >= 0);
  const negative = byAct.find((label) => pole(label.direction) < 0);
  const out: CardV13Line[] = [];
  // gloss 在 soul_trait_label 里本身就是完整句（定义句以句号收尾），模板又补一个句号，
  // 生产卡上真出现过「…随后收回。。」。统一先抹掉结尾标点，再由模板只补一个句号。
  const clause = (gloss: string): string =>
    gistInto(gloss, TRAIT_LINE_MAX_CHARS, warnings, "性格").replace(/[。！？；，、]+$/u, "");
  // E4 不依赖 E3：只准入过负向标签（只记着毛病、还没长出底子）时，「但也有例外」照样要说——
  // 它说的是「这条底子会被自己破掉」，前提是底子那行没说出口时它反而是唯一的一条自我认识。
  if (positive) out.push({ text: `底子上，我${clause(positive.gloss)}。` });
  if (negative) out.push({ text: `但也有例外：${clause(negative.gloss)}。` });
  return out;
}

function quoteLinesFor(line: CardV13Line): CardV13Line[] {
  const quotes = (line.fewShot ?? []).map((q) => oneLine(q)).filter((q) => q !== "");
  if (quotes.length === 0) return [];
  // C2（2026-11-23 复核）：声明句与观察句都已按「一句话」压到 40 字（gistInto），只有原话证物
  // 原样放——生产说话块最长一行 56 字正是从这一层进来的（「有米饭我就立刻开心了，配个番茄炒蛋
  // 或者一碗汤就够了 要是想省事…」）。这一块的规格是「他一句话怎么说」，超过 40 字的引文
  // 已经不是一句口头话，是一整段独白。
  // 只做**挑选**不改字：引文改一个字就成伪造引证。
  // 生产实测（2026-11-23）：本条只有一条 42 字的长独白时，早先的「退回最短那条」把它印成了
  // 44 字的一行，C2 于是从 3/3 掉到 1/3——所谓「退回最短」在只有一条时等于没退回。
  // 现在一条够短的都没有就干脆不印：这一项宁可少一条证物，也不把独白伪装成口癖。
  const short = quotes.filter((q) => q.length <= VOICE_QUOTE_MAX_CHARS);
  if (short.length === 0) return [];
  const pool = short;
  return pool.slice(0, VOICE_QUOTE_MAX_PER_ITEM).map((quote) => ({
    text: `「${quote}」`,
    ...(line.evidenceIds && line.evidenceIds.length > 0 ? { evidenceIds: line.evidenceIds } : {}),
  }));
}

function voiceBlock(
  input: SoulCardV13Input,
  warnings: string[],
  claimed: ReadonlySet<string> = new Set<string>(),
): BuiltV13Block | null {
  // P4：先切句再剔残片，然后才取前 3 句——先 slice 会把名额浪费在残片上，
  // 后面三条完整句子反而进不来（大肥鱼首版卡面实测：第三条是「句尾常常不带标点，或者用「。」）。
  const declaredAll = sentences(input.profile.voice ?? "").filter((text) => !isBrokenFragment(text));
  // A20（2026-11-24 生产实测）：这里原本只取前 3 句，于是生产 voice 的第 4 句
  // 「会打错字，会用 emmm 哈哈哈 啊啊啊 嗯… 这种口气。」永远进不了卡——
  // 而它是全部 7 句里唯一交代口气词的那句。卡上从不出现 emmm/哈哈哈，模型也就从不这么说话；
  // L5.3 实测 emmm 0 次、哈哈哈 0 次，根因在这一行，不是模型不听指令。
  // 取前 4 句：语句量与口癖同样属于「怎么说」，前 3 句只覆盖了长度、拆条、标点三件。
  const declared = declaredAll.slice(0, 4);
  // P6（2026-11-25）：六轴句整层退出卡面与注入面。
  // 原来这里印一句「我说话是这样：话可以说得缓一点，先把话说软一点…」——那是把六个轴的数值
  // 平均成人话，读起来是参数不是人；更要紧的是它把「怎么说话」规定死了，而她自己怎么说
  // 早就写在 soul_persona 的 voice 层（生产那行 active 原句就在下面 declared 里）。两套「怎么说」
  // 并排出现时，模型跟的是被规定的那句，不是她自己那句。
  // 六轴从此只作判侧（sentenceMax 与违约读数）与漂移账本，不再出句子；性格进注入面靠性格块的
  // traitLines 两行（底子上 / 但也有例外），那两行有 gloss 出处，是她的毛病不是她的参数。
  if (declared.length > 0) {
    // A1r5（2026-11-23）：过去是 declared 有就用 declared + 六轴句，观察层整层不看——生产实测
    // 六轴句从 v1336 起取代了观察层原句（55 字 → 26 字），EV4 那些「被指出错时我先认」的原句整卡零痕迹、无 warning，
    // 而六轴句本身去重后只有 3 种、冷暖分支因 warmth 全库 ≤0.119 恒不触发，等于把更富信息的一行换成一句口头禅。
    // 现在：声明层原句 → 观察层补 1 行 → 六轴句排最后（不再垄断，也不再顶掉观察行）。
    // A1r6（2026-11-23）：这一层只留 1 行，多出来的过去零痕迹——生产 agt-2m7buribzz 的 voice 层 3 行
    // （全 degraded）只有 1 行进卡，另两句「我句子短、先摆结论」在注入文本里一次都不出现，读卡人看不到被丢。
    const observedAll = (input.lines?.voice ?? []).filter((line) => !claimed.has(oneLine(line.text)));
    const observed = observedAll.slice(0, 1);
    if (observedAll.length > 1) {
      const droppedObserved = observedAll.slice(1).map((line) => oneLine(line.text)).filter((t) => t !== "").slice(0, 3);
      warnings.push(
        `voice_observed_overflow:说话块只留 1 条观察层现行句，另有 ${observedAll.length - 1} 条没进卡（${droppedObserved.join("／")}…）`,
      );
    }
    // 声明句在前，紧跟它自己的语体证物（原话取自 voice 条目），再排观察层原句。
    // C3（2026-11-23）：原话证物从「只取进卡那 1 条观察行」改为「取全部观察行」。
    // 生产 voice 层 3 行只有 1 行进卡，另 2 行的 fewShot 因这条 slice(0,1) 整卡零痕迹；
    // 而这 2 行本身进不进卡是句长/预算的事，它们的原话是纯证物、不占整句预算，
    // 拿出来只多一两行引号，正好把 C3「整行就是一句原话」从 2 条补到 3 条以上。
    const declaredQuotes = observedAll
      .flatMap((line) => quoteLinesFor(line))
      .slice(0, VOICE_QUOTE_MAX_TOTAL);
    // C3（2026-11-23 复核）：原话证物不能只从「活下来的行」身上取。
    // 生产 voice 层 3 行每行都带 2 条逐字原话，可其中两行因为近同义被判重掉
    // （cardLinesFromItems 的 nearDuplicateText）——句子没进卡是句子的事，
    // 它们身上的原话是纯证物、不占整句预算，跟着一起消失是白丢。
    // 这里补齐：拿已经出过的原话做排除，按剩余名额把别的条目上的原话补进来。
    const used = new Set(declaredQuotes.map((line) => line.text));
    const extraQuotes: CardV13Line[] = [];
    // 同一条句长口径：补齐名额时也先取一句话长度的原话，长的留在池子里不用。
    const extras = (input.voiceQuotes ?? [])
      .map((q) => oneLine(q))
      .filter((q) => q !== "" && q.length <= VOICE_QUOTE_MAX_CHARS);
    for (const quote of extras) {
      if (declaredQuotes.length + extraQuotes.length >= VOICE_QUOTE_MAX_TOTAL) break;
      const text = `「${quote}」`;
      if (text === "「」" || used.has(text)) continue;
      used.add(text);
      extraQuotes.push({ text });
    }
    const lines: CardV13Line[] = [
      // C2：声明层三句各按「一句话」压到 40 字以内（生产那句 55 字的排比长句整块只剩 1 分）。
      ...declared.map((text) => ({ text: gistInto(text, 40, warnings, "说话") })),
      ...declaredQuotes,
      ...extraQuotes,
      // C2（2026-11-23 复核）：观察层原来不过句长门——生产那句 55 字的排比长句正是从这一层进来的
      // （声明层已经压过，卡上仍 55 字说明它是 observed）。说话块的规格是「他怎么说」，
      // 一层里一半行按一句话压、一半行原样放，等于没压；两层同口径才算把 C2 收掉。
      ...observed.flatMap((line) => [
        // A2r10（2026-11-23 生产实测）：这一层是**观察层转述**，不是原话——里面写的是「我爱把话
        // 递成两个让他挑的选项」，那个「他」就是正在跟我说话的你。性格块早就做了
        // secondPersonForYou（A2r1），说话块这一层漏了，于是身份段里留着第三人称，
        // 读卡的人会以为这张卡在讲第三个角色。引号里逐字转述不动（secondPersonForYou 按引号切段）。
        { ...line, text: gistInto(secondPersonForYou(line.text), 40, warnings, "说话") },
        // 原话证物（「…」整行）是逐字引语，一个字都不改：改了就成伪造引文。
        ...quoteLinesFor(line),
      ]),
      // P6：六轴句不再排这里——它已整层退出（见本函数上方注释）。
    ];
    // 只有观察层原句时来源是 observed；这里只要有一句是拿来的（声明或推导），就不该整块写 observed。
    const source = declared.length > 0 ? "declared" : observed.length > 0 ? "observed" : "derived";
    return blockOf("voice", lines, warnings, 0, { source });
  }
  // 没有声明就走观察层原句：来源跟着实际取材走，不能再标 declared/high。
  // A1（2026-11-20 复核）：性格块的三组轮转里也含 voice 组，同一句会被两块各取一次，
  // 生产 v1231–v1242 连续 12 张卡性格与说话重叠 2 行（完全相同的句子，白占预算）。
  // claimed 是前面块已经用掉的行，这里直接跳过；全被占就整块省略（信息已在性格块里）。
  const remaining = (input.lines?.voice ?? []).filter((line) => !claimed.has(oneLine(line.text)));
  if (remaining.length === 0) {
    warnings.push("voice_claimed_by_character:说话块的行已被性格块用过，整块省略");
    return null;
  }
  if (remaining.length > 2) {
    const droppedRest = remaining.slice(2).map((line) => oneLine(line.text)).filter((t) => t !== "").slice(0, 3);
    warnings.push(
      `voice_observed_overflow:说话块只留 2 条观察层原句，另有 ${remaining.length - 2} 条没进卡（${droppedRest.join("／")}…）`,
    );
  }
  return blockOf(
    "voice",
    remaining.slice(0, 2).flatMap((line) => [
      { ...line, text: gistInto(secondPersonForYou(line.text), 40, warnings, "说话") },
      ...quoteLinesFor(line),
    ]),
    warnings,
    0,
    { source: "observed" },
  );
}

/**
 * 我们：「关系事实 + 连续状态」——human 层里身份/相处/约定/要求四类字段，
 * 加上阶段 2 的 soul_person_relation（你与<名字>：<谓词>）与 soul_person_state 四轴。
 * 先结构化、后观察层：调用方按在场者限定范围（personScoped）时，不再回退
 * persona 的 relationship 行——那是事件流水账，也会把别人的关系史漏进来。
 * 一条事实都没有就整块省略（不写「我们是搭子」这种没有来源的关系类型）。
 */
const US_FIELD_TEMPLATES: Record<string, (rest: string) => string> = {
  // A1r4（2026-11-23）：person 档案字段表里 alias=称呼 一直没有任何块认领，生产
  // 「称呼：代号 q4-orchestration」整行静默消失（生活块与我们块各报一条 human_field_unmapped）。
  // 称呼是「我怎么叫他」，属关系面，归这一块。
  称呼: (rest) => `我称呼你：${rest}`,
  身份: (rest) => `你是${rest}`,
  相处: (rest) => `相处上，${rest}`,
  // P6：与「说话方式」同病——值本身常以「约定」起（「约定：约定晚上十点后不催你干活」），
  // 照套模板会印成「我们说好：约定晚上…」。模板已说明这是约定，重复的那个词删掉。
  约定: (rest) => `我们说好：${rest.replace(/^约定[：:]?\s*/u, "")}`,
  要求: (rest) => `你要求我：${rest}`,
  // L4.4（2026-11-23）：从生活块迁来的两栏。它们描述的是对方的日子，归关系面。
  近况: (rest) => `你最近${rest}`,
  经历: (rest) => `你经历过${rest}`,
};

/** 一条 voice 条目最多带出 2 条原话（与 worker.ts:569 的抽取要求同数）；整块最多 4 条。 */
const VOICE_QUOTE_MAX_PER_ITEM = 2;
/** 原话证物的句长上限：与 gistInto 给声明/观察句的 40 字同口径（只用于挑选，不用于截断）。 */
const VOICE_QUOTE_MAX_CHARS = 40;
const VOICE_QUOTE_MAX_TOTAL = 4;

/** 四轴阈值：偏离默认 0.5 至少 0.15 才写，否则「还没长出来」会被读成性格。 */
const PERSON_STATE_STRONG = 0.65;
const PERSON_STATE_WEAK = 0.35;

/** 四轴 → 一句判断（P7 起【关于对面】也要这些句子，故导出）。 */
export function personStateLines(state: CardV13PersonState, warnings: string[]): CardV13Line[] {
  const name = oneLine(state.name ?? "");
  if (name === "") {
    warnings.push("person_unresolved:" + state.personKey);
    return [];
  }
  const evidence = state.evidenceIds?.length ? { evidenceIds: state.evidenceIds.slice(0, 3) } : {};
  const out: CardV13Line[] = [];
  if (state.trust >= PERSON_STATE_STRONG) out.push({ text: `我信${name}，答应过的事会兑现。`, ...evidence });
  else if (state.trust <= PERSON_STATE_WEAK) out.push({ text: `对${name}，我还不敢全信，先看下一次。`, ...evidence });
  if (state.affinity >= PERSON_STATE_STRONG) out.push({ text: `和${name}说话，我不用端着。`, ...evidence });
  else if (state.affinity <= PERSON_STATE_WEAK) out.push({ text: `和${name}还隔着一点，没到随口说话的地步。`, ...evidence });
  if (state.respect >= PERSON_STATE_STRONG) out.push({ text: `${name}的判断我服，说不行我会先停下来想。`, ...evidence });
  if (state.obligation >= PERSON_STATE_STRONG) out.push({ text: `我欠${name}一件还没还的事。`, ...evidence });
  return out;
}

function usBlock(input: SoulCardV13Input, warnings: string[]): BuiltV13Block | null {
  // L4.4（2026-11-23）：近况/经历这两栏从生活块迁到这一块——它们讲的是「你的日子」，
  // 属关系面。时序仍是 近况 > 经历 > 其余（与生活块同一张表），否则同一份档案在两个块里排序不一致。
  const human: Array<{ line: CardV13Line; rank: number; index: number }> = [];
  const unmapped: string[] = [];
  for (const line of input.lines?.human ?? []) {
    const parsed = splitField(line.text);
    if (!parsed) continue;
    const template = US_FIELD_TEMPLATES[parsed.field];
    if (!template) {
      // 生活块拥有的字段（喜欢/雷点/反感/说话方式）由生活块渲染，不在这里报。
      if (LIFE_FIELD_TEMPLATES[parsed.field] !== undefined) continue;
      // A1r4（2026-11-23）：与生活块同因——模板表没有的字段整行静默消失。
      unmapped.push(parsed.field);
      continue;
    }
    human.push({
      line: {
        // A2r3（2026-11-23）：human 行过去只做 secondPersonForYou（引号外的他/她→你），
        // 行首主语「他/她」原样留着——「他把界划得很清楚…」于是进了「我们」块，
        // 读卡的人看不出那是正在跟他说话的你。与关系行同一把梳子。
        text: template(leadSubjectToYou(secondPersonForYou(parsed.rest))),
        ...(line.evidenceIds?.length ? { evidenceIds: line.evidenceIds } : {}),
      },
      rank: HUMAN_FIELD_PRIORITY[parsed.field] ?? 9,
      index: human.length,
    });
  }
  // 近况是 TTL 7 天的现行事实，必须先到位；否则「你最近怎么样」这条最该进提示词的行
  // 会被几条稳定的泛化描述按传入顺序挤到第 6 格之后（A4r3 在场时踩过同款）。
  const humanLines: CardV13Line[] = human
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((x) => x.line);
  if (unmapped.length > 0) {
    warnings.push(`human_field_unmapped:我们块没有这些字段的模板，整行没有进卡（${[...new Set(unmapped)].sort().join("、")}）`);
  }
  const structuredRelations = (input.structured?.relations ?? [])
    .map((line) => ({
      // A2r2（2026-11-23）：关系行整句都可能带「他」——「我漏掉一处，他不替我补」里的他
      // 就是正在跟我说话的你。引号内逐字转述不动（secondPersonForYou 按引号切段）。
      text: leadSubjectToYou(secondPersonForYou(speakerSafe(line.text))),
      ...(line.evidenceIds?.length ? { evidenceIds: line.evidenceIds } : {}),
    }))
    .filter((line) => line.text !== "");
  const stateLines = (input.structured?.personStates ?? [])
    .flatMap((state) => personStateLines(state, warnings))
    .slice(0, 3);
  const scoped = input.structured?.personScoped === true;
  const observedRelations: CardV13Line[] = scoped
    ? []
    : (input.lines?.relationship ?? []).map((line) => ({
        // A2r2（2026-11-23）：同 structuredRelations。
        text: leadSubjectToYou(secondPersonForYou(speakerSafe(line.text))),
        ...(line.evidenceIds?.length ? { evidenceIds: line.evidenceIds } : {}),
      }));
  // 取行优先级（t16 定死，别再倒过来）：已回指的结构化关系 > human 的泛化描述 > 状态维度 > 观察层关系。
  // 关系事实先占前 4 格（生产 agt-h6dp2dvr4a 的何晨卡有 4 条：上级/徒弟/同事/客户），human 其后最多 6 条，
  // 整块上限 8 行——这样 human 占满也不会把第 4 条关系挤掉（core-relations 2026-11-10 实测过 4 条边只出 3 行）；
  // 关系永远不会被裁到 0：它在数组最前，且 slice(0,4) 已封顶。320 字仍由 capBlockLines 硬裁，超了先丢尾。
  const lines = [
    ...structuredRelations.slice(0, 4),
    ...humanLines.slice(0, 6),
    ...stateLines,
    ...observedRelations.slice(0, 2),
  ];
  const structuredUsed = structuredRelations.length > 0 || stateLines.length > 0;
  const block = blockOf(
    "us",
    lines.slice(0, 8),
    warnings,
    0,
    structuredUsed ? { source: "structured", confidence: "medium" } : undefined,
  );
  if (!block) warnings.push("missing_person_state");
  return block;
}

/**
 * 现在：慢心境（soul_mood_state）或即时读数（soul_state）与基线比，写「偏沉/偏松/更稳」不写数字；
 * 注意力/下一步只在 soul_working_state 有未过期行时写，目标只接 active/blocked。
 * 阈值 0.1 是有意的粗粒度：小波动不该让整卡每 tick 换一次文本。
 */
function goalLine(goal: CardV13Goal): CardV13Line {
  const evidence = goal.evidenceIds?.length ? { evidenceIds: goal.evidenceIds.slice(0, 3) } : {};
  const title = oneLine(goal.title ?? "");
  if (goal.status === "blocked") {
    const reason = oneLine(goal.blockedReason ?? "");
    return { text: reason === "" ? `卡在：${title}` : `卡在：${title}（${reason}）`, ...evidence };
  }
  return { text: `下一步：${title}`, ...evidence };
}

/**
 * soul_working_state.current_focus 不是纯句子：goals.ts 的 buildWorkingState 把它拼成
 * 「在做：…；欠着：…；卡住：…」的复合锚，自带标签。卡面这行本身已经叫「手上在做」，
 * 再直拼就会出「手上在做：在做：…」（t25/F2）。这里只取「在做」那一段并抹掉它自带的前缀；
 * 没有「在做」段（只剩欠着/卡住）时返回空——那两种状态由下面的 goals 行与「还欠着」表述，
 * 不在这行重复。没有前缀的纯文本（测试/旧数据）原样返回。
 */
function doingText(raw: string): string {
  const text = oneLine(raw);
  if (text === "") return "";
  if (/^(?:在做|手上在做)[：:]/u.test(text)) {
    const first = text.split("；")[0] ?? "";
    return first.replace(/^(?:在做|手上在做)[：:]\s*/u, "").trim();
  }
  if (/^(?:欠着|卡住)[：:]/u.test(text)) return "";
  return text;
}

const BAND_ENTER = 0.15;

/**
 * 档位词（moodLabelForDeviation 的派生六档）——它们描述「偏离的方向与幅度」，不是对某件事的情绪。
 *
 * A2r7（2026-11-23）生产实测：soul_mood_state 落库 label=失落、衰减后偏离只有 -0.03，
 * reconcileMoodLabel 按「名与偏离反向」把它换成「平静」，而 soul_state.emotion_object 还是
 * 「我今天有点难过」。卡上于是印出「心里那点平静还在，冲着我今天有点难过」：
 * 前半句说没有情绪，后半句说有一件事在影响我。原因不是数据脏，是两类名词混用了一个句式。
 * 判据落在这里而不是渲染侧临时判断：档位词后面一律不挂宾语。
 */
const MOOD_BAND_LABELS = new Set<string>(["低落", "偏沉", "略沉", "平静", "略暖", "偏暖", "高涨"]);

/**
 * 情绪词的正负极性。用途只有一个：判断「心里那点 X 还在，冲着 Y」两半是否自洽。
 *
 * A2r9（2026-11-23 生产实测）：A2r7 用「是不是档位词」做判据，挡住了「平静地难过」，
 * 但也把**所有**带宾语的档位句一起挡了（DD1 从 4/4 掉到 2/4）。而生产上真正的问题不是
 * 「档位词不许带宾语」，是 soul_state.emotion_object 停在旧的负向事件上（「我今天有点难过」），
 * 而此刻心境已经转正（偏暖）——两半说的是两件事。判据换成「极性能不能对上」：
 * 同向才印宾语，反向一律只写「还在」，中性宾（说不出正负）照印。
 */
const LABEL_POSITIVE = ["开心", "高兴", "振奋", "欣慰", "自豪", "感激", "安心", "释然", "踏实", "笃定", "惊喜", "轻松", "满足", "暖", "高涨"];
const LABEL_NEGATIVE = ["低落", "偏沉", "略沉", "失落", "难过", "伤心", "委屈", "失望", "郁闷", "不爽", "烦躁", "恼火", "紧张", "害怕", "焦虑", "不安", "愧疚", "尴尬", "害羞", "无奈", "悬", "着急", "累", "烦", "憋", "压着", "绷", "揪"];

// 「不开心 / 没高兴 / 不太舒服」：正向词前面挂否定，整句是负向。
// 不做这一刀，emotionPolarityOf("特别不开心") 会命中「开心」判成正向，
// 于是「偏暖 + 特别不开心」被当成同向照挂——那正是 A2r9 要挡的场景。
const NEGATED_POSITIVE = /(?:不|没|别|无)(?:太|特别|很|怎么)?(?:开心|高兴|快乐|舒服|好受|满意|顺心|爽)/u;

function emotionPolarityOf(text: string): -1 | 0 | 1 {
  const t = String(text ?? "");
  if (t === "") return 0;
  if (NEGATED_POSITIVE.test(t)) return -1;
  for (const token of LABEL_NEGATIVE) if (t.includes(token)) return -1;
  for (const token of LABEL_POSITIVE) if (t.includes(token)) return 1;
  return 0;
}

/**
 * 「还允许继续宣称上一档」的幅度门槛，取尾巴死区（`baselineToneOf` 的第一档 0.10）同口径。
 *
 * A2-D3（2026-11-20）：旧滞回对「上一档」无条件粘连，只认反向越过 ±0.15。于是出现两类假宣称：
 *  1) 方向反了仍照旧——生产实测上一档=偏沉、当前 dv=+0.1193，卡写「比基线偏沉」而同一时刻
 *     尾巴按同一份 mood 写「底子略偏积极」，一卡一尾互相打脸；
 *  2) 偏离缩到噪声底仍照旧——上一档=偏沉、dv 衰减到 -0.079 时卡还写「比基线偏沉」，尾巴写「底子平静」。
 * 根因是把「不让带边抖动翻面」实现成了「不许换档」。现在改成标准双阈值滞回：
 *  进入某方向要 |dv| >= BAND_ENTER（0.15），保持某方向只要 |dv| >= BAND_HOLD（0.10，与尾巴死区同口径）。
 * 于是同侧 0.16↔0.12 的强弱抖动仍不翻面，而方向反转、或幅度缩回死区，卡就不再宣称那个方向。
 */
const BAND_HOLD = 0.10;

/**
 * R26-2 / R28 / A2-D3：双阈值滞回的三档判别。
 * 无上一档（首张卡）：按 |dv| >= 0.15 单点判方向，其余回中间档。
 * 有上一档：同侧且 |dv| >= 0.10 → 保持上一档；否则 |dv| >= 0.15 才换到对面档，再不然回中间档。
 * 保持档只覆盖「同一方向上的强弱抖动」，不覆盖方向反转与幅度缩回死区——
 * 卡和尾巴读的是同一份心境数据，不能对「现在是偏还是平」给出两个答案。
 */
function pickBand(
  delta: number,
  previous: string | undefined,
  labels: { up: string; down: string; mid: string },
): string {
  const magnitude = Math.abs(delta);
  const direction = delta > 0 ? labels.up : labels.down;
  const prev = previous === labels.up ? labels.up : previous === labels.down ? labels.down : "";
  if (prev === "") return magnitude >= BAND_ENTER ? direction : labels.mid;
  const sameSide = (prev === labels.up && delta > 0) || (prev === labels.down && delta < 0);
  if (sameSide && magnitude >= BAND_HOLD) return prev;
  return magnitude >= BAND_ENTER ? direction : labels.mid;
}

function nowBlock(input: SoulCardV13Input, warnings: string[]): BuiltV13Block | null {
  const working = input.structured?.working ?? null;
  const goals = (input.structured?.goals ?? []).filter((g) => g.status === "active" || g.status === "blocked");
  if (!working) warnings.push("missing_working_state");

  const structuredMood = input.structured?.mood ?? null;
  const mood = structuredMood ?? input.mood;
  const lines: CardV13Line[] = [];
  let structuredUsed = structuredMood !== null;

  if (mood) {
    // 基线只认 soul_state（soul_mood_state 没有基线列）；缺基线时用 v13 的固定默认。
    const baselineValence = input.mood?.baselineValence ?? 0;
    const baselineArousal = input.mood?.baselineArousal ?? 0.3;
    const dv = mood.valence - baselineValence;
    const da = mood.arousal - baselineArousal;
    // A1 Round7：原来 ±0.1 单点比较 + 10 分钟 tick 的衰减/加料，让「更活一点 / 松紧和平时差不多」
    // 在阈值附近周期翻面（生产 12 张快照严格 A/B 交替）。这里把中性带拉宽到 ±0.15：
    // 单张卡只能按 ±0.15 判初值；真正的滞回由上一档承担（见下一段）。
    // 单次渲染拿不到——这条只降低翻面频率，不消除（见 docs §5.9 局限）。
    // R28：滞回改为粘性——上一档存在时，只有反向跨过 0.15 才换到对面档，
    // 档内（含回到 0 附近）一律留在原档；没有上一档（首张卡/旧快照无锚句）按 ±0.15 单点判定。
    const tone = pickBand(dv, input.structured?.previousAnchor?.tone, { up: "偏轻", down: "偏沉", mid: "还算稳" });
    const energy = pickBand(da, input.structured?.previousAnchor?.energy, {
      up: "更活一点",
      down: "更收着一点",
      mid: "松紧和平时差不多",
    });
    const evidence = structuredMood?.causeEventIds?.length
      ? { evidenceIds: structuredMood.causeEventIds.slice(0, 3) }
      : {};
    lines.push({ text: `比基线${tone}，${energy}。`, ...evidence });
    // DD4：方向句紧跟在强度句之后——先「多沉」，再「往哪走」，读起来才是一段沿革而不是两句话。
    const trendText = oneLine(input.moodTrendLine ?? "");
    if (trendText !== "") lines.push({ text: trendText });
    const label = oneLine(structuredMood?.label ?? input.mood?.emotionLabel ?? "");
    // A2：结构化心境行本身带强度（soul_mood_state）；回退的即时情绪看 emotionIntensity/emotionAt。
    // 过期或强度归零一律不写——「正在消退」不能变成永久状态。
    // A2 Round11：过期判据要用调用方给的「现在」（assembleSoulCard 的 now），否则卡侧
    // 过期断言无法被 now 钉住，同一输入在不同时刻渲染结果不同。
    const renderNow = typeof input.now === "string" && input.now !== "" ? input.now : new Date().toISOString();
    // A2：结构化慢心境同样会过期。旧实现只在 structuredMood === null 时判，
    // 于是 soul_mood_state 里 intensity=0 / 19 天前的「平静」仍会写「心里那点平静还在」。
    const structuredStale =
      structuredMood !== null &&
      ((structuredMood.intensity !== undefined && structuredMood.intensity <= 0.01) ||
        (structuredMood.updatedAt !== undefined &&
          structuredMood.updatedAt !== "" &&
          isStoredEmotionExpired(
            {
              label,
              intensity: Number(structuredMood.intensity ?? 0),
              at: structuredMood.updatedAt,
              asOf: structuredMood.updatedAt,
            },
            renderNow,
          )));
    // A2 Round16：旧实现在缺 emotionWrittenAt 时把 asOf 退成 emotionAt，等于把「落库时已经衰减过的强度」
    // 再从事件时刻衰减一遍（二次衰减），把还活着的情绪提前判死。写入时刻未知时只信强度门，
    // 不再做年龄/衰减推算——宁可多留一条低强度情绪，也不把「他刚说过的话」判成过期。
    const fallbackWrittenAt = String(input.mood?.emotionWrittenAt ?? "");
    const fallbackStale =
      structuredMood === null &&
      input.mood?.emotionAt !== undefined &&
      input.mood?.emotionIntensity !== undefined &&
      (Number(input.mood.emotionIntensity) <= 0.01 ||
        (fallbackWrittenAt !== "" &&
          isStoredEmotionExpired(
            {
              label,
              intensity: Number(input.mood.emotionIntensity),
              at: String(input.mood.emotionAt),
              asOf: fallbackWrittenAt,
            },
            renderNow,
          )));
    const staleEmotion = structuredMood !== null ? structuredStale : fallbackStale;
    if (label !== "" && !staleEmotion) {
      // t25/F1：这是 soul_state.emotion_object 最后一个直拼入口。历史脏值
      // （「用户（姓名未提供）是林夏的师父」）与写入侧共用 emotion.ts 的同一把尺子，
      // 不在卡面抄判断；挡掉后只写「心里那点X还在。」，不改写、不解释、不补别的句子。
      const rawObject = oneLine(input.mood?.emotionObject ?? "");
      // A2r7/A2r9（2026-11-23）生产实测：soul_mood_state 落库 label=失落、valence -0.03，
      // reconcileMoodLabel 判「名与偏离反向」→ 换成档位词「平静」，而 emotion_object 仍是
      // 「我今天有点难过」。卡上于是印出「心里那点平静还在，冲着我今天有点难过」——
      // 前半句说没有情绪，后半句说有一件事在影响我。
      //
      // A2r7 的第一版判据是「是不是档位词」，档位词一律不挂宾语。它挡住了这句话，
      // 但也把所有带宾语的档位句一起挡掉（DD1 从 4/4 掉到 2/4），因为真问题不是
      // 「档位词不许带宾语」——是**两半的极性对不上**：label 说此刻偏正/中性，
      // object 说的是过去的负向事件。判据换成极性对账：
      //   情绪名是中性的（平静/意外…）→ 它不是在评价什么，「冲着谁」无处可挂 → 只写「还在」
      //   两半极性都明确且相反 → 同上（A2r7 那个「平静地难过」就是这一档）
      //   一正一中性 / 同向 → 照挂（「偏暖」+「今天真的超开心」「失落」+「窗外那场雨」）
      //
      // 为什么中性名要单独一刀：A2r7 的生产现场是 label=平静(dv -0.03) + object=我今天有点难过。
      // 只比「两侧极性是否相反」放过它——因为「平静」不带极性，0 与 -1 不算冲突。
      // 但「平静」的语义是「没有被什么事搅动」，它后面跟宾语本身就是病句，不是配错标签。
      const objPolarity = emotionPolarityOf(rawObject);
      const labelPolarity = emotionPolarityOf(label);
      const polarityConflict =
        labelPolarity === 0 || (objPolarity !== 0 && objPolarity !== labelPolarity);
      const object = rawObject === "" || polarityConflict || !isReusableAffectObject(rawObject) ? "" : rawObject;
      lines.push({ text: object === "" ? `心里那点${label}还在。` : `心里那点${label}还在，冲着${object}。`, ...evidence });
    }
  } else {
    warnings.push("missing_mood_state");
  }

  // A2r5/D3：心境的行为落点。此前心境在卡上只有叙述句（「比基线偏沉」）与结构化 mood 段，
  // 模型读完知道「我压着」，但不知道自己该怎么说话——D3 实测两人格连负/连正刺激下输出无差异。
  // 这一行把「偏离多少」翻成「话怎么收」，与六轴那行同源（temperament.ts 纯函数、无 IO）。
  const moodTone = input.moodTone ?? moodToneFromMood(mood);
  const moodBehavior = moodBehaviorLine(moodTone);
  if (moodBehavior !== null) lines.push({ text: moodBehavior });
  // A1r8（2026-11-23）：「现在」块同句两遍。
  // 生产实测卡上并排两行——「手上在做：中午前把目录交出去，不空口说在做」
  // 「下一步：中午前把目录交出去，不空口说在做」——currentFocus 与 currentGoalId 指向同一件事时，
  // 两条路径各写一遍同一句话。这里记住已渲染的正文，后面 goal 行命中同一句就不再写。
  let focusText = "";
  if (working) {
    const focus = doingText(working.currentFocus ?? "");
    if (focus !== "") {
      focusText = focus;
      lines.push({ text: `手上在做：${focus}` });
      structuredUsed = true;
    }
    for (const question of working.openQuestions ?? []) {
      const text = oneLine(question);
      if (text === "") continue;
      lines.push({ text: `还欠着：${text}` });
      structuredUsed = true;
      if (lines.length >= 4) break;
    }
  }

  /** 与「手上在做」同一件事的目标不再重复写：目标标题就是那句话本身时（互相包含即算同一件事）。 */
  const sameAsFocus = (goal: CardV13Goal): boolean =>
    focusText !== "" && (oneLine(goal.title ?? "") === focusText || oneLine(goal.title ?? "").includes(focusText) || focusText.includes(oneLine(goal.title ?? "")));

  const current = working?.currentGoalId ? goals.find((g) => g.goalId === working.currentGoalId) : undefined;
  if (current && !sameAsFocus(current)) {
    lines.push(goalLine(current));
    structuredUsed = true;
  } else if (!current) {
    const active = goals.find((g) => g.status === "active" && !sameAsFocus(g));
    const blocked = goals.find((g) => g.status === "blocked" && !sameAsFocus(g));
    const next = active ?? blocked;
    if (next) {
      lines.push(goalLine(next));
      structuredUsed = true;
    }
  }

  if (lines.length === 0) return null;
  return blockOf(
    "now",
    lines,
    warnings,
    0,
    structuredUsed ? { source: "structured", confidence: "medium" } : { source: "derived", confidence: "low" },
  );
}

/**
 * 记得：校准句在前（按域给出可证伪的把握度），self 层场景在后。
 * 有校准时自我场景只留两条——校准句要占位，否则 300 字先裁掉的恰好是它；
 * 没有校准就是原来的三条自我行（旧输出一个字不变）。
 */
function memoryBlock(input: SoulCardV13Input, warnings: string[]): BuiltV13Block | null {
  // 2026-11-23 去报表化（标准 G1）：校准统计不再进卡。
  // 原来这块是「N 次里成了 M 次」的报表，全卡最像仪表盘的一处，而它对人怎么做事没有增量——
  // 一个人知道自己「容易把话说满」就够了，不需要把样本量与偏差值写在脸上。
  // 校准读数改由每轮尾巴（turn-state 的通道 B）承担：那里本来就要说「这一轮」的状态，
  // 数字放在时效通道里比放在身份段里更像实话。
  // A2r8（2026-11-23 生产实测）：这块是全卡唯一不做人称转换的块，于是只在这里留下
  // 「我答应自己：他不想说话时我不催…」——同一张卡上别处都叫「你」，只有这行把对方叫「他」，
  // 读起来像在说第三个人。self 层记的是「我给自己立的规矩」，规矩的对象始终是正在说话的你。
  // 引号内的逐字转述照样不动（secondPersonForYou 按引号切段）。
  const selfLines = (input.lines?.self ?? []).slice(0, 3).map((line) => ({
    text: leadSubjectToYou(secondPersonForYou(speakerSafe(line.text))),
    ...(line.evidenceIds?.length ? { evidenceIds: line.evidenceIds } : {}),
  }));
  const confidence = calibrationConfidence(input.calibration ?? []);
  return blockOf("memory", selfLines, warnings, 0, confidence ? { confidence } : undefined);
}

/**
 * 边界：boundary 层原句（≤3 条，P2 由 2 提到 3：边界是最该完整的块）+
 * 红线逐条 verbatim（受保护，永不丢）。
 */
function boundariesBlock(input: SoulCardV13Input, warnings: string[]): BuiltV13Block | null {
  const redlineWarnings: string[] = [];
  const redlines = clampRedlines(
    (input.profile.redlines ?? []).filter((r) => r.active !== false),
    redlineWarnings,
  );
  warnings.push(...redlineWarnings);
  // A6 回退（2026-11-23）：上一版按「禁令句在前」重排过边界行，想多换一条短禁令的分。
  // 生产实测净损：挤掉的那条「他连着几轮说查不到…我也不去改动你质疑的那段」是全卡唯一带
  // 「连着几轮」的句子（D 面情绪沿革靠它），换上来的一条只是形态更像禁令。
  // 形态是尺子的偏好，内容才是这张卡的用处 —— 名额仍按原顺序取 3 条，不按形态重排。
  const boundaryLines = [...(input.lines?.boundary ?? [])]
    .slice(0, 3)
    .map((line) => ({
      // A2r1（2026-11-23）：边界块记的是「我为你守的线」——「他质疑的那一段」「他会感知到的现场」
      // 句中的「他」就是你。引号内的逐字转述不动。
      text: leadSubjectToYou(secondPersonForYou(speakerSafe(line.text))),
      ...(line.evidenceIds?.length ? { evidenceIds: line.evidenceIds } : {}),
    }));
  const redlineLines = redlines.map((text) => ({ text }));
  if (redlineLines.length === 0) {
    // A1r4（2026-11-23）：读法常量写着「红线逐条不可协商」，而声明层没给红线时卡里 0 条、
    // protectedTail=0、capBlockLines 的「红线不丢」退化成普通裁剪，全程无自陈。
    // 这里把「这一轮其实没有红线」说出来，别让读卡的人以为边界块已经含红线。
    warnings.push("redlines_empty:声明层没有给红线，边界块只有观察行，「红线不丢」保护未启用");
  }
  // A1（2026-11-20 复核）：这一块只要有 boundary 层原句，就不能整块标 declared/high——
  // 生产实测 3 行里 2 行是系统自己判过 frozen、valid_to 早已过期的观察行，卡面却写
  // 「声明层、高置信、无需证据」。只有纯红线（用户声明）才保留 declared。
  const override = boundaryLines.length > 0 ? { source: "observed" as const } : undefined;
  return blockOf("boundaries", [...boundaryLines, ...redlineLines], warnings, redlineLines.length, override);
}

/**
 * 最近的变化：narrative 层一到两句（「我从什么走到什么、放弃了什么」）。
 *
 * 2026-11-23 试过在这里挡「工作日志/周报」行（带周次、任务编号、竖线分栏），
 * 结果是叙事层自己写的合法章节标题也被一并挡掉（narrative-e2e 用它验证自传成章）。
 * 结论：卡面这一层分不出「章节标题」与「任务流水」——两者形态相同，
 * 差别在内容是不是任务。要挡流水得在上游 narrative 生成侧判，不在渲染层猜。渲染层原样输出。
 */
function recentBlock(input: SoulCardV13Input, warnings: string[]): BuiltV13Block | null {
  const rows = (input.lines?.narrative ?? []).slice(0, 2).map(
    (line) => ({
      // A2r1（2026-11-23）：「最近的变化」是「我从什么走到什么」，句中的「他」就是跟我一起走过这段的你。
      // 引号内的逐字转述不动（那里可能是第三方的话）。
      text: secondPersonForYou(oneLine(line.text)),
      ...(line.evidenceIds?.length ? { evidenceIds: line.evidenceIds } : {}),
    }),
  );
  // A1r8（2026-11-23）：上一版结论是「渲染层分不出章节标题与任务流水，不要在渲染层猜」——
  // 那是判据按「有竖线/有周次」泛判的结果，把叙事层自己的章节标题也一起挡了。
  // 生产实测真正该挡的只有一种：以日期开头、且带「任务 N｜MM-DD」周报分栏的行
  // （「2026-11-09 那周：任务 1｜11-13：任务：你先写后端代码吧……」）。
  // 判据收窄到必须同时命中周报形态，并且**全被挡掉时回退原样输出**：
  // 宁可混进一条流水，也不让这一块变空、更不误伤合法章节。
  const isTaskLog = (text: string): boolean =>
    /^\d{4}-\d{1,2}-\d{1,2}\s*那?周?[:：]/u.test(text.trim()) &&
    /(?:任务|追责|肯定|分歧|拍板)\s*\d+\s*[｜|]/u.test(text);
  const kept = rows.filter((line) => !isTaskLog(oneLine(line.text)));
  if (kept.length === 0 && rows.length > 0) {
    warnings.push("recent_task_log:最近的变化整块都是任务流水（周次+任务编号），本该全部挡掉，为不空块先原样保留");
    return blockOf("recent", rows, warnings);
  }
  if (kept.length < rows.length) {
    warnings.push(`recent_task_log:挡掉 ${rows.length - kept.length} 行任务流水（周次+任务编号），这块只写「我从什么走到什么」`);
  }
  return blockOf("recent", kept, warnings);
}

interface BuiltV13 {
  blocks: BuiltV13Block[];
  warnings: string[];
}

/** 九块构建（每块用自己的上限裁剪），按 CARD_V13_BLOCK_ORDER 返回已排序的块。 */
export function buildV13Blocks(input: SoulCardV13Input): BuiltV13 {
  const warnings: string[] = [];
  const builders: Record<CardV13BlockKey, (i: SoulCardV13Input, w: string[]) => BuiltV13Block | null> = {
    firstLook: firstLookBlock,
    life: lifeBlock,
    character: characterBlock,
    voice: voiceBlock,
    us: usBlock,
    now: nowBlock,
    memory: memoryBlock,
    boundaries: boundariesBlock,
    recent: recentBlock,
  };
  const blocks: BuiltV13Block[] = [];
  // 跨块去重：性格块会从 identity/values/voice 三组各取行，说话块默认又取 voice 前两行，
  // 于是同一句在卡上出现两次（生产实测 12 张连续卡重叠 2 行）。把已用行传给说话块（A1 复核）。
  let claimed = new Set<string>();
  for (const key of CARD_V13_BLOCK_ORDER) {
    const block =
      key === "voice" ? voiceBlock(input, warnings, claimed) : builders[key](input, warnings);
    if (block) {
      blocks.push(block);
      if (key === "character") {
        // 性格块可能改写过原句（「我站在「X」这一边：Y」→「我把「X」当成底线：Y」），
        // 所以判定「voice 行是否已被用过」要同时认原句与改写句。
        const used = new Set(block.lines);
        claimed = new Set<string>();
        for (const line of input.lines?.voice ?? []) {
          const text = oneLine(line.text);
          const stance = /^我站在「(.+?)」(?:这)?一边[：:]\s*/u.exec(text);
          const rewrite =
            stance && stance[1] && text.slice(stance[0].length).trim() !== ""
              ? `我把「${stance[1]}」当成底线：${text.slice(stance[0].length).trim()}`
              : undefined;
          if (used.has(text) || (rewrite !== undefined && used.has(rewrite))) claimed.add(text);
        }
      }
    } else warnings.push(`block_omitted:${CARD_V13_BLOCK_TITLES[key]}`);
  }
  return { blocks, warnings };
}

/** 一块的正文（第一眼不带小标题：卡是从名字开始读的，其余块以小标题起一行）。 */
function renderV13Block(block: BuiltV13Block): string {
  if (block.id === "firstLook") return block.lines.join("\n");
  return `${CARD_V13_BLOCK_TITLES[block.id]}\n${block.lines.join("\n")}`;
}

function renderV13Body(blocks: ReadonlyArray<BuiltV13Block>): string {
  return blocks.map(renderV13Block).join("\n\n");
}

/**
 * v3 锚卡（ADR-0030 D2，2026-11-24）：卡从「九块说明书」降级为锚。
 *
 * 为什么不再按九块拼：L6 基线实测卡面 2003 字，其中禁令 + 元规则 810 字（40.4%），
 * 模型读到的是一套守规矩的说明。真人不需要说明书，只需要知道三件事：
 * 我是谁、我跟眼前这个人是什么关系、有一条不能碰的线。
 *
 * 刻意不放「此刻在哪」：这两段注入载荷被插件冻结 6 小时（dsh-plugin/src/persona-card.ts:91-98），
 * 而此刻每轮都变。A5 已定这条口径——「现在」只由每轮尾巴（GET /v3/soul/turn）承担。
 */
export const CARD_V13_WHO_MAX_CHARS = 120;
export const CARD_V13_RELATION_MAX_CHARS = 80;
export const CARD_V13_REDLINE_MAX_CHARS = 60;
/** 锚卡正文（不含读法与尾注）的参考硬顶；整卡 ≤450 由此加固。 */
export const CARD_V13_ANCHOR_CARD_MAX_CHARS = 350;

/**
 * P6（2026-11-25）：注入面 self 段的上限。
 *
 * 卡面（GET /v3/soul/card 的 text）仍只印「她是谁 / 我们怎么相处」两段——它给人读；
 * self 是同一份素材的第一人称长版，只进提示词、不印在卡面上，所以预算单独算。
 * 初值 700 是按「五段各两三句 + 原话证物」估的；生产实测五段全量 1206 字，700 会把
 * 「她怎么选」「她怎么说话」整块丢掉（self_trimmed 告警点名），而那两块正是这段要讲的事。
 * 去掉用户画像行之后仍约 970 字，故上调到 1000（见设计文档 R8：这个数要灰度调）。
 */
export const CARD_V13_SELF_MAX_CHARS = 1200;

/**
 * P6：声明层有红线时，self 段收尾的身份句。
 *
 * 旧口径是红线段里那句「不承认自己是 AI、程序、语言模型」——它把三个否定身份先念一遍，
 * 说多少遍都在提醒读卡的人她可能是其中一个。这里换成第一人称的身份陈述：
 * 它守的是同一件事（她是谁不因为被追问而改口），但不写出任何一个要被否认的词。
 */
const SELF_IDENTITY_CLAUSE = "我是谁这件事，不因为谁怎么问而变。";

/** 唯一保留的人格禁令：不承认自己是程序（D7）。其余禁令由 value-gate 与插件固定段兜底。 */
const SAFETY_REDLINE = /(?:AI|人工智能|模型|机器人|程序|助手)/iu;
/** 声明层一条红线都没有时的兜底（红线是 D7 唯一允许留在卡上的禁令）。 */
const SAFETY_REDLINE_FALLBACK = "我不承认自己是 AI 程序。";

interface AnchorCardParts {
  who: string;
  relation: string;
  redline: string;
  /** 真正在锚卡上出现过内容的块（其余块只留在结构化数据与 GET /v3/soul/card 的元数据里）。 */
  usedBlocks: CardV13BlockKey[];
}

function anchorCardParts(
  input: SoulCardV13Input,
  blocks: ReadonlyArray<BuiltV13Block>,
  warnings: string[],
): AnchorCardParts {
  const find = (id: CardV13BlockKey): BuiltV13Block | undefined => blocks.find((b) => b.id === id);
  const usedBlocks: CardV13BlockKey[] = [];

  const firstLook = find("firstLook");
  const name = oneLine(input.profile.name ?? "");
  const firstLookTexts = firstLook?.lines ?? [];
  // 逐句拼接：先抹掉行尾已有标点，再统一用「。」收——否则「小满」+「我是小满。」会拼出双句号。
  const joinSentences = (parts: string[]): string =>
    parts
      .map((t) => oneLine(t).replace(/[。！？；，、\s]+$/u, ""))
      .filter((t) => t !== "")
      .join("。") + "。";
  const whoTexts = firstLookTexts.filter((t) => oneLine(t) !== name);
  // P6（2026-11-25）：六轴句不再并进 who 段。它把六个轴的数值翻成一句「我说话是这样：…」，
  // 既是参数冒充性格，又把「怎么说」规定死（卡面该说的是她是谁，不是她该怎么开口）。
  // 轴漂移的可观测面改由账本承担（soul_ledger 的 trait drift 一直在记）。
  // 学到的身份规则（identity 层）同样必须有一句进卡：它落在性格块，而性格块不上榜——
  // 全不进等于「学到的规则永远不影响说话」，soul-learning 的闭环就断在读卡这一步。
  // 排在名字与自我描述之后、六轴句之前：先读她是谁，再读她怎么说话。
  const identityTop = oneLine(input.lines?.identity?.[0]?.text ?? "");
  const whoParts = [name, ...whoTexts, identityTop].filter((t) => t !== "");
  const whoRaw = whoParts.length === 0 ? "" : joinSentences(whoParts);
  const who = whoRaw === "" ? "" : gistInto(whoRaw, CARD_V13_WHO_MAX_CHARS, warnings, "她是谁");
  // who 段有 120 字硬顶，拼进去的句子可能被 gist 截掉；只有真的留在 who 里的来源才记进 usedBlocks，
  // 否则 inCard 会替一句根本没上卡的话作证。
  const trimmedOf = (t: string): string => oneLine(t).replace(/[。！？；，、\s]+$/u, "");
  const included = (t: string): boolean => t !== "" && who.includes(trimmedOf(t));
  if (name !== "" || whoTexts.some((t) => included(t))) usedBlocks.push("firstLook");
  if (included(identityTop)) usedBlocks.push("character");
  // P6：who 段不再有六轴句，voice 块也就不必替它记一笔「上过卡」。

  // 关系段按整行累积到 80 字，停在上一条完整行——按分句累积会停在
  // 「…；相处上，」这种半句上，印在卡上像坏掉的文本。
  const clampLines = (parts: string[], limit: number, label: string): string => {
    let acc = "";
    for (const p of parts) {
      const next = acc === "" ? p : acc + "；" + p;
      if (next.length > limit) break;
      acc = next;
    }
    if (acc !== "") return acc;
    return parts.length === 0 ? "" : gistInto(parts.join("；"), limit, warnings, label);
  };
  const us = find("us");
  const relationParts = (us?.lines ?? []).map((l) => oneLine(l)).filter((t) => t !== "");
  const relation = clampLines(relationParts, CARD_V13_RELATION_MAX_CHARS, "关系");
  if (relation !== "") usedBlocks.push("us");

  // 红线取自边界块的 protectedTail（boundariesBlock 把声明层红线原样放在尾部）。
  const boundaries = find("boundaries");
  const tailCount = boundaries?.protectedTail ?? 0;
  const redlineTexts = boundaries
    ? boundaries.lines.slice(boundaries.lines.length - tailCount).map((l) => oneLine(l))
    : [];
  const safety = redlineTexts.find((t) => SAFETY_REDLINE.test(t)) ?? redlineTexts[0] ?? "";
  const redline =
    safety === ""
      ? SAFETY_REDLINE_FALLBACK
      : gistInto(safety, CARD_V13_REDLINE_MAX_CHARS, warnings, "红线");
  if (safety !== "") usedBlocks.push("boundaries");

  return { who, relation, redline, usedBlocks };
}

export function renderPersonaCardV13(input: SoulCardV13Input): PersonaCardV13Snapshot {
  const built = buildV13Blocks(input);
  const warnings = [...built.warnings];
  const parts = anchorCardParts(input, built.blocks, warnings);
  // P5（2026-11-25）：卡面只留「她是谁」与「我们怎么相处」两段。红线不进卡面——
  // 禁令式内容全部搬到注入面的红线段（随卡变化的 tdb-agemem:persona-redline）与
  // 固定契约段（tdb-agemem:format-contract），卡面禁令计数因此归零。
  const body = [parts.who, parts.relation].filter((s) => s !== "").join("\n\n");
  const unused = built.blocks.filter((b) => !parts.usedBlocks.includes(b.id));
  if (unused.length > 0) {
    const titles = unused.map((b) => CARD_V13_BLOCK_TITLES[b.id]).join("/");
    warnings.push(
      "anchored_card:锚卡只用第一眼/我们两段，其余 " +
        unused.length +
        " 块（" +
        titles +
        "）只留在结构化数据里，不进卡面",
    );
  }

  // 读法常量不再进卡面（也不再进 hash 材料）：它的职责已被末尾锚的收尾句
  // 「怎么说话、怎么做事，照这张卡来。用「你」自称。」与插件的固定契约段接手。
  const material = body;
  const hash = sha256(material);
  const version = CARD_V13_SCHEMA_VERSION;
  const tail = "<!-- persona-card v=\"" + version + "\" hash=\"" + hash.slice(0, 12) + "\" -->";
  // 卡面全空（没名字、没关系、没自我描述）时不留前导空行：text 就只剩尾注一行。
  const text = material === "" ? tail : material + "\n\n" + tail;
  if (text.length > CARD_V13_ANCHOR_CARD_MAX_CHARS) {
    warnings.push(
      "锚卡 " + text.length + " 字，超过 " + CARD_V13_ANCHOR_CARD_MAX_CHARS + " 的目标（各段已按上限收过，这里只报不截）",
    );
  }

  const used = new Set(parts.usedBlocks);
  const blocks: CardV13BlockMeta[] = CARD_V13_BLOCK_ORDER.map((id) => {
    const block = built.blocks.find((b) => b.id === id);
    const title = CARD_V13_BLOCK_TITLES[id];
    if (!block) {
      return {
        id,
        title,
        chars: 0,
        inCard: false,
        text: "",
        source: "absent",
        confidence: "absent",
        evidenceIds: [],
        warnings: ["block_omitted:" + title],
      };
    }
    const blockText = block.lines.join("\n");
    return {
      id,
      title,
      chars: blockText.length,
      inCard: used.has(id),
      text: blockText,
      source: block.source,
      confidence: block.confidence,
      evidenceIds: evidenceOf(block.lineEvidence),
      warnings: [...new Set(block.warnings)],
    };
  });
  const sources = Object.fromEntries(blocks.map((b) => [b.id, b.source])) as Record<
    CardV13BlockKey,
    CardV13Source
  >;
  const signature = built.blocks.map((b) => b.id + ":" + b.lines.join("\u0001")).join("\u0002");
  return {
    schema: "13",
    version: input.version,
    hash,
    text,
    chars: text.length,
    blocks,
    sources,
    warnings: [...new Set(warnings)],
    signature,
  };
}

/** P6：self 段的读序，以及超预算时的让位顺序（rank 小的先被丢：说明书感最重的先让位）。 */
const SELF_PART_PLAN: ReadonlyArray<{ block: CardV13BlockKey; label: string; rank: number }> = [
  { block: "firstLook", label: "她是谁", rank: 3 },
  { block: "voice", label: "她怎么说话", rank: 2 },
  { block: "character", label: "她怎么选", rank: 1 },
  { block: "us", label: "她和他之间", rank: 2 },
  { block: "life", label: "她正在过的日子", rank: 4 },
];

/** 行末补句号：块里的行本身不带标点（「大肥鱼」「我最喜欢白米饭」），拼成段就得自己收句。 */
function sentenceEnded(text: string): string {
  const t = text.trim();
  if (t === "") return "";
  // P6：只认真正的句末标点。引号/右括号收尾不代表这句话写完（「…被称作「老何」」），
  // 把 」 也算句末会让下一行直接黏在引号后面（生产实测「「老何」你同一天里把…」）。
  if (/[。！？…]$/u.test(t)) return t;
  // P6：块里的行常以分句标点收尾（「…用空格断句少用句号；」），直接补句号会拼出「；。」。
  // 先把行尾的分句标点去掉，再补一个句号。
  return t.replace(/[；;，,、：:]$/u, "") + "。";
}

/**
 * P6：self 段是「她自己的自述」，不是他的档案。
 *
 * 「我们」与「生活」两个块里掺着 human 层的他方字段（近况/经历/身份/喜欢/说话方式/相处），
 * 它们渲染出来是「你最近…」「你喜欢…」「相处上，…」——那是他，不是她；他的画像在 head-pack
 * 里已经整份注入（生产实测 1830 字），self 段再抄一遍既占额度又把她挤掉。
 * 判据：只对他、一句「我」都没有的行不收；带「我」的关系行（「你难过时会直接把话丢过来…
 * 我们之间默认…」）是两人之间的实情，照收。
 */
function isOnlyAboutHim(text: string): boolean {
  const t = oneLine(text);
  if (t === "") return true;
  if (!/我/u.test(t) && /^(?:你|相处上，|我们说好：)/u.test(t)) return true;
  return false;
}

function selfPartTextOf(block: BuiltV13Block | undefined): string {
  if (block === undefined) return "";
  return block.lines
    .filter((line) => !isOnlyAboutHim(line))
    .map((line) => sentenceEnded(oneLine(line)))
    .filter((t) => t !== "")
    .join("");
}

/** 把 agent_life 的 doings 句剥掉时间状语（与 turn-state-assembler 的回落同一口径）。 */
function stripDoingLead(text: string): string {
  return text
    .trim()
    .replace(/^(?:我)?(?:这两天|最近|这几天|正在|刚)(?=在|把|弄|写|改|做|对|跑)/u, "")
    .trim();
}

/**
 * P6（2026-11-25）：注入面的 self 段 —— 第一人称的「她自己」。
 *
 * 为什么另起一段而不是把卡面拉长：卡面（renderPersonaCardV13 的 text）是给人读的摘要，
 * 它只有两段；提示词里要的是「我是谁、我怎么说话、我怎么选、我和他之间、我正在过的日子」
 * 连着说完的一段自述。两者素材同源（同一批 blocks），但读法不同：卡面是第三人称速览，
 * self 是第一人称自述。
 *
 * 红线不再单独成段：声明层有红线时只补一句第一人称的身份陈述（SELF_IDENTITY_CLAUSE），
 * 不再印「不承认自己是 AI、程序、语言模型」——那句先把三个要被否认的身份念一遍。
 */
function buildSelfTextV13(
  input: SoulCardV13Input,
  built: { blocks: ReadonlyArray<BuiltV13Block> },
  warnings: string[],
): string {
  const parts: Array<{ label: string; rank: number; text: string }> = SELF_PART_PLAN.map((plan) => ({
    label: plan.label,
    rank: plan.rank,
    text: selfPartTextOf(built.blocks.find((b) => b.id === plan.block)),
  })).filter((part) => part.text !== "");

  const hasRedlines = (input.profile.redlines ?? []).length > 0;
  const whoPart = parts.find((part) => part.label === "她是谁");
  if (hasRedlines) {
    if (whoPart !== undefined) whoPart.text += SELF_IDENTITY_CLAUSE;
    else parts.unshift({ label: "她是谁", rank: 3, text: SELF_IDENTITY_CLAUSE });
  }

  // 手上正在做的事排在「日子」的最后一句：它每轮都变，不能进卡面，但自述里必须有。
  const focus = stripDoingLead(oneLine(input.structured?.working?.currentFocus ?? ""));
  if (focus !== "") {
    const days = parts.find((part) => part.label === "她正在过的日子");
    const line = `我现在在${focus}。`;
    if (days !== undefined) days.text += line;
    else parts.push({ label: "她正在过的日子", rank: 4, text: line });
  }

  if (parts.length === 0) return "";
  const render = (): string => parts.map((part) => part.text).filter((t) => t !== "").join("\n\n");
  let text = render();
  if (text.length > CARD_V13_SELF_MAX_CHARS) {
    const dropped: string[] = [];
    for (const part of [...parts].sort((a, b) => a.rank - b.rank)) {
      if (text.length <= CARD_V13_SELF_MAX_CHARS) break;
      if (part.text === "") continue;
      part.text = "";
      dropped.push(part.label);
      text = render();
    }
    if (dropped.length > 0) {
      warnings.push(`self_trimmed:超过 ${CARD_V13_SELF_MAX_CHARS} 字，按让位顺序丢掉（${dropped.join("、")}）`);
    }
    if (text.length > CARD_V13_SELF_MAX_CHARS) {
      text = gistInto(text, CARD_V13_SELF_MAX_CHARS, warnings, "自己");
    }
  }
  return text;
}

function segmentHash(text: string): string {
  return text === "" ? "" : sha256(text);
}

function segmentOf(text: string, warnings: string[]): CardSegment {
  return { text, chars: text.length, hash: segmentHash(text), warnings };
}

/**
 * 末尾锚的收尾句：只留「照这张卡来」与「用你自称」两件格式事（23 字）。
 * ADR-0030 D7 之后，所有禁令式契约（红线不可协商 / 不谈卡本身 / 不写 Markdown /
 * 不说首先其次 / 不复述 / 不解释自己在做什么）全部移进插件的固定契约段
 * （dsh-plugin 的 tdb-agemem:format-contract，≤60 字、不随卡变化、不计入人格字数），
 * 卡面不再印任何一条禁令；value-gate 的 style_format 仍兜底 Markdown。
 */
export const CARD_ANCHOR_TAIL = "怎么说话、怎么做事，照这张卡来。用「你」自称。";

/** 注入载荷的自陈（a1r2 / a4r2）：卡面字数与真正进提示词的字数必须能分开读。 */
export interface CardSegmentCoverage {
  /** 卡面正文（她是谁 + 关系两段正文之和，不含尾注）。 */
  totalChars: number;
  /** 三段注入载荷的实际长度（identity + anchor + redline）。 */
  injectedChars: number;
  /** P5：读法常量已移出卡面与注入面，字段留作口径兼容，恒为 0。 */
  readerNoteChars: number;
  anchorTailChars: number;
  /** P5：红线段字数（随卡变化的禁令段，独立于卡面）。 */
  redlineChars: number;
  /** P6：self 段字数（第一人称长版，只进提示词，不印在卡面上）。 */
  selfChars: number;
  /** 只出现在 GET /v3/soul/card 响应里、从不进提示词的块。 */
  omittedKeys: CardV13BlockKey[];
  omittedChars: number;
}

/**
 * P5（2026-11-25）：注入面拆三段 —— 身份 / 末尾锚 / 红线，卡面只留前两段。
 *
 * 为什么红线必须离开卡面：L6.5 判的是「卡面禁令 + 元规则字占比 ≤10%」，
 * who(120) + relation(80) 之后再塞 24 字红线，占比最低也 10.5%，算术上无解。
 * 红线是声明层数据（meta_agent_persona.redlines_json），不能硬编码进插件的静态契约段，
 * 于是单独成段、跟着卡走，注册在锚之后、固定契约段之前。
 *
 * P6（2026-11-25）：再并一段 self —— 第一人称的她自己（她是谁 / 怎么说话 / 怎么选 /
 * 和他之间 / 正在过的日子）。identity 与 anchor 保留一版兼容（旧插件仍按它们读），
 * redline 的内容改由 self 的身份句承担，段本身保留但只在声明层确有红线时非空。
 */
export function buildCardSegmentsV13(
  input: SoulCardV13Input,
): {
  identity: CardSegment;
  anchor: CardSegment;
  redline: CardSegment;
  self: CardSegment;
  coverage: CardSegmentCoverage;
} {
  const built = buildV13Blocks(input);
  const identityWarnings: string[] = [...built.warnings];
  const parts = anchorCardParts(input, built.blocks, identityWarnings);

  // 身份段 = 她是谁 + 关系。读法常量不再出现在这里：它已由锚的收尾句
  // 与插件固定契约段接手，卡面与身份段都不再印「读法」。
  // 「此刻」不在这里：三段都被插件冻结 6 小时，只由每轮尾巴承担（A5）。
  const identityText = [parts.who, parts.relation].filter((s) => s !== "").join("\n\n");
  // P6：末尾锚不再复述六轴句（六轴已整层退出注入面），只留收尾那句「照这张卡来」。
  // 锚本身保留一版兼容：旧插件还在按 identity/anchor 两段取卡。
  const anchorText = CARD_ANCHOR_TAIL;
  const anchorWarnings: string[] = [];
  if (parts.who === "" && parts.relation === "") {
    anchorWarnings.push("锚卡没有身份素材：名字、自我描述、关系行都没有，只剩收尾句");
  }

  // P6：self 段是第一人称长版，素材是同一批 blocks，不进卡面、只进提示词。
  const selfText = buildSelfTextV13(input, built, identityWarnings);

  const used = new Set(parts.usedBlocks);
  const omittedBlocks = built.blocks.filter((b) => !used.has(b.id) && b.id !== "now");
  const coverage: CardSegmentCoverage = {
    totalChars: (parts.who + parts.relation).length,
    injectedChars: identityText.length + anchorText.length + parts.redline.length + selfText.length,
    readerNoteChars: 0,
    anchorTailChars: CARD_ANCHOR_TAIL.length,
    redlineChars: parts.redline.length,
    selfChars: selfText.length,
    omittedKeys: omittedBlocks.map((b) => b.id),
    omittedChars: omittedBlocks.reduce((n, b) => n + b.lines.join("\n").length, 0),
  };
  return {
    identity: segmentOf(identityText, identityWarnings),
    anchor: segmentOf(anchorText, anchorWarnings),
    // 红线段的告警跟身份段走：它取的是同一次 anchorCardParts 的边界块结果。
    redline: segmentOf(parts.redline, []),
    // self 段的告警同样跟身份段走：它和身份段用的是同一次 buildV13Blocks 结果。
    self: segmentOf(selfText, identityWarnings),
    coverage,
  };
}

