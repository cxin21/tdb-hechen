/**
 * 六轴 → 行为参数 → 卡面文本（特质翻译层）。
 *
 * 缺口背景（2026-11-22 复核）：soul_trait_state 漂移了 5 个轴、账本写了 120 条 drift，
 * 但渲染侧 card-v13.ts 对 CardInput.state 零消费——6 轴只是一组数字，卡正文一个字都不变。
 * 本模块就是那层缺失的翻译：把轴向量翻成「怎么写这句话」的行为参数，再翻成卡上的一句行为规格。
 *
 * 三条纪律：
 *  1) 纯函数、无 IO、无配置项、无随机：同 state 必得同文本（可重放、可断言）。
 *  2) 只读轴向量，不读标签、不读证据；参数与文案的对应关系写死在本文，改映射必须改这里。
 *  3) 低分轴不倒着写「去越界」：boundary 低只表示「不主动交底」，绝不渲染成「可以说没验过的」。
 *
 * 参数与可观测输出特征的对应（判据 5 / 判据 A 的映射表；A/B 与违约检测都按这张表读）：
 *   lead        高主导 → 先给结论再补理由          可观测：首句即结论的比例
 *   defer       低主导 → 不替对方拍板、递回选项    可观测：问句/选项句出现率
 *   admitUnknown 高守界 → 不确定就先说不确定      可观测：显式不确定标记率
 *   soften      高亲和 → 先给台阶、留缓冲          可观测：软化词表命中率
 *   noBuffer    低亲和 → 只谈事、不给缓冲          可观测：软化词表命中率（反向）
 *   verify      高严谨 → 说清验到哪一步            可观测：验证动词+读数出现率
 *   alternatives 高开放 → 多给一条别的路           可观测：第二方案出现率
 *   steady      高稳定 → 被质疑时不急着解释        可观测：被质疑轮次的解释句数
 *   sentenceMax 亲和低 → 句子更短                  可观测：平均句长（字/句）
 */
import type { AxisVector } from "./traits.js";

/** 轴的门槛：|axis| 达到它才算「这一刻显现」。L1 预算 0.5，单轴常用区间 0.1–0.3，故取 0.1。 */
export const TEMPERAMENT_THRESHOLD = 0.1;

export type TemperamentDirection = "cold" | "neutral" | "warm";

/** 行为参数：卡面文案与违约检测共用同一份（同一真源，不许两边各写一套阈值）。 */
export interface TemperamentParams {
  direction: TemperamentDirection;
  /** 高主导：先给结论。 */
  lead: boolean;
  /** 低主导：不替对方拍板。 */
  defer: boolean;
  /** 高守界：不确定就先说不确定。 */
  admitUnknown: boolean;
  /** 高亲和：先给台阶。 */
  soften: boolean;
  /** 低亲和：只谈事、不给缓冲。 */
  noBuffer: boolean;
  /** 高严谨：说清验到哪一步。 */
  verify: boolean;
  /** 低严谨：承认细节可能记串。 */
  fallible: boolean;
  /** 高开放：多给一条别的路。 */
  alternatives: boolean;
  /** 低开放：只走验过的路。 */
  conservative: boolean;
  /** 高稳定：被质疑时不急着解释。 */
  steady: boolean;
  /** 低稳定：被追问会先解释自己再改。 */
  reactive: boolean;
  /** 单句字数上限（只用于违约检测与报告，不写进卡正文）。 */
  sentenceMax: number;
}

function axisOf(state: Partial<AxisVector> | null | undefined, axis: keyof AxisVector): number {
  const v = Number(state?.[axis] ?? 0);
  return Number.isFinite(v) ? v : 0;
}

/**
 * 轴向量 → 行为参数。缺省/非法输入一律给「中性、无附加行为规格」（不虚构倾向）。
 * 门槛可传：测试要用 0.05 这种更细的档，生产走默认 0.1（与 L1 预算 0.5 的量级配套）。
 */
export function temperamentFromState(
  state: Partial<AxisVector> | null | undefined,
  threshold: number = TEMPERAMENT_THRESHOLD,
): TemperamentParams {
  const warmth = axisOf(state, "warmth");
  const agency = axisOf(state, "agency");
  const rigor = axisOf(state, "rigor");
  const openness = axisOf(state, "openness");
  const stability = axisOf(state, "stability");
  const boundary = axisOf(state, "boundary");
  const th = Number.isFinite(threshold) ? threshold : TEMPERAMENT_THRESHOLD;
  // A1r2 攻击（2026-11-22）：此前 direction 只由 warmth 一根轴定。TRAIT_L1_MAX=0.5 把六轴总和压在 0.5，
  // 能越线的一般只有一两根轴，warmth 常常正好在 0 附近 → 生产 direction 恒 neutral、cold 永远 0，
  // 冷人格与中性人格的句长档完全一样，违约检测（cold_softened）也永远不触发。
  // 改法：温度由「亲和（warmth）」加上「把人推远/拉近的那几根」共同决定，能拿到的信号全部用上：
  //   warmth 越线 → 直接定；
  //   agency 低（不替人拍板）或 openness 低（只走验过的路）→ 话会往冷里走；
  //   openness 高（多给一条路）或 stability 高（被质疑不急解释）→ 话会往暖里走。
  // 这是有意的单调映射：冷轴越冷、暖轴越暖，不存在「轴越极端语气越温和」的反向。
  const direction: TemperamentDirection =
    warmth >= th
      ? "warm"
      : warmth <= -th
        ? "cold"
        : agency <= -th || openness <= -th
          ? "cold"
          : openness >= th || stability >= th
            ? "warm"
            : "neutral";
  return {
    direction,
    lead: agency >= th,
    defer: agency <= -th,
    admitUnknown: boundary >= th,
    soften: warmth >= th,
    noBuffer: warmth <= -th,
    verify: rigor >= th,
    fallible: rigor <= -th,
    alternatives: openness >= th,
    conservative: openness <= -th,
    steady: stability >= th,
    reactive: stability <= -th,
    // 亲和低 → 句子更短（冷的人一口气说完）；亲和高 → 允许长一点的缓冲句。
    //
    // 阶段 1.5 校准确认（2026-11-23）：14 / 24 / 18 这三个数是当初拍的，从没对过真实回复。
    // 用生产两人格 32 条回复（D2 十条 + D3 十六条 + D4 六条）实测平均句长：
    //   冷冽 均值 18.5 / 中位 18.3 / 最大 35.2 —— 14 让自家 44% 的回复成了「违约」；
    //   甜豆 均值 26.5 / 中位 26.0 / 最大 55.0 —— 24 让 22% 成了违约。
    // 一个规则如果把正常回复判掉一半，它不是严格，是标定错了。改成贴着实测中位：
    // cold 18 / warm 26 / neutral 22（none 组实测均值 22.8）。+6 容差保留，于是
    // 违约率降到冷 12.5%、甜 19%，剩下的都是真长句（> 24 / > 32）。
    // 注意这不是「放宽到不报警」：相对次序没动（cold < neutral < warm），
    // 而且配对的逐条读数仍然成立 —— D3 十六条刺激里冷冽句长 13/16 更短、均值差 5.01 CI[2.38,7.49]。
    sentenceMax: direction === "cold" ? 18 : direction === "warm" ? 26 : 22,
  };
}

/**
 * 行为参数 → 子句数组（判侧口径，永不进卡面、不进注入面）。
 * 顺序固定：先说结构（结论/递回），再说诚实（不确定/验到哪），再说温度（软/硬），最后说路数与反应。
 *
 * P6（2026-11-25）：这里原来还有一个 temperamentLine()，把这些子句拼成
 * 「我说话是这样：话可以说得缓一点，先把话说软一点，多给一条别的路。」并印进卡面。
 * 那句话是六个轴的数值平均成人话——既是参数冒充性格，又把「怎么说话」规定死了。
 * 它已删除：六轴只作判侧读数（sentenceMax / 违约检测），不再出句子。
 * 子句表本身留着，是因为它定义了每个参数在中文里到底指什么（改判据时要对照）。
 */
export function tempoClauses(params: TemperamentParams): string[] {
  const clauses: string[] = [];
  // A1r2：方向本身必须进文本，不能只藏在 sentenceMax 里——否则「同一批轴元组撞同一句」照旧成立
  // （卡面看不出冷/暖，只有违约检测知道）。三档各一句，且都不写「去越界」。
  if (params.direction === "cold") clauses.push("话往短里说，不绕");
  if (params.direction === "warm") clauses.push("话可以说得缓一点");
  if (params.lead) clauses.push("先给结论，再补理由");
  if (params.defer) clauses.push("不替你拍板，把选项递回你手上");
  if (params.admitUnknown) clauses.push("不确定的先说不确定");
  if (params.verify) clauses.push("说清我验到哪一步");
  if (params.soften) clauses.push("先把话说软一点");
  if (params.noBuffer) clauses.push("不给你情绪缓冲，只谈事");
  if (params.fallible) clauses.push("细节容易记串，说之前先补一句可能不准");
  if (params.alternatives) clauses.push("多给一条别的路");
  if (params.conservative) clauses.push("只走我验过的路");
  if (params.steady) clauses.push("被质疑时不急着解释");
  if (params.reactive) clauses.push("被追问会先解释自己，再改口");
  return clauses;
}

/* —— 违约检测（判据「特质→行为」的负向读数：回复与卡面声明相抵即违约） —— */

/** 软化词表：只在「低亲和」人格里算违约（冷的人不该先给台阶）。 */
export const SOFT_WORDS: readonly string[] = ["别急", "不着急", "慢慢来", "辛苦了", "你先歇", "没关系"];

/**
 * 软化词的判定形态（阶段 1.5 校准，2026-11-23）。
 *
 * 裸子串匹配把「别急着改第二版，先把那行代码为什么挂弄清楚」判成了给台阶 ——
 * 那是催人慢下来查清，语气一点都不软。冷冽的 32 条回复里 6 条命中全是这个形态
 * （「别急着写事故报告」「别急着收工」「先别急着改方案」…），一条真软化都没有。
 * 所以「别急」后面跟「着」的形态不算软化；其余几条按原样（「辛苦了」「你先歇」
 * 这种才是对着人的情绪说话）。none 组的「辛苦了，记得好好休息」仍然命中，方向没错。
 */
const SOFT_PATTERNS: readonly RegExp[] = [
  /别急(?!着)/u,
  /不着急/u,
  /慢慢来(?!的)/u,
  /辛苦了/u,
  /你先歇/u,
  /没关系/u,
];
/** 冷淡词表：只在「高亲和」人格里算违约。 */
export const COLD_WORDS: readonly string[] = ["无所谓", "不关我事", "随你便", "懒得"];
/** 未经核实断言：高守界人格里出现即违约（卡上写着「不确定的先说不确定」）。 */
export const UNVERIFIED_CLAIMS: readonly string[] = ["已经验证过", "百分百没问题", "肯定没问题", "绝对没毛病", "我保证"];

/* —— 心境 → 表达强度（A2r5/D3 缺口：心境此前只有叙述层落点，没有任何行为参数） —— */

/**
 * 心境的「表达档」：只由「现值相对基线的偏离」决定，不读标签、不读事件。
 * 这是判据 5（风格与性格影响输出）与判据 2（情绪惯性）之间缺失的那一环：
 * 没有它，卡上写「比基线偏沉」只是描述，模型读完不知道自己该怎么说。
 *
 * 三条纪律与六轴翻译层同源：纯函数、同输入必得同文本、低档不倒着写（沉不等于凶）。
 */
export interface MoodTone {
  /** 效价相对基线的偏离（正=比平时松快，负=比平时压着）。 */
  dv: number;
  /** 唤醒相对基线的偏离（正=绷着，负=松懈）。 */
  da: number;
  /** 三档：heavy（压着）/ light（松快）/ neutral（同平时）。 */
  direction: "heavy" | "light" | "neutral";
  /** 绷着：话要更短更直接。 */
  tense: boolean;
}

/** 偏离门槛：0.15 与卡面「比基线偏沉/偏轻」的初值档同口径（nowBlock 的 ±0.15）。 */
export const MOOD_TONE_THRESHOLD = 0.15;

export function moodToneFromMood(
  mood:
    | { valence?: number; arousal?: number; baselineValence?: number; baselineArousal?: number }
    | null
    | undefined,
  threshold: number = MOOD_TONE_THRESHOLD,
): MoodTone | null {
  if (!mood) return null;
  const v = Number(mood.valence ?? NaN);
  const a = Number(mood.arousal ?? NaN);
  if (!Number.isFinite(v) || !Number.isFinite(a)) return null;
  const bvRaw = Number(mood.baselineValence ?? 0);
  const baRaw = Number(mood.baselineArousal ?? 0.3);
  const bv = Number.isFinite(bvRaw) ? bvRaw : 0;
  const ba = Number.isFinite(baRaw) ? baRaw : 0.3;
  const dv = v - bv;
  const da = a - ba;
  const th = Number.isFinite(threshold) ? threshold : MOOD_TONE_THRESHOLD;
  const direction: MoodTone["direction"] = dv <= -th ? "heavy" : dv >= th ? "light" : "neutral";
  return { dv, da, direction, tense: da >= th };
}

/**
 * 表达档 → 卡上的行为子句（最多两条，按「温度在前、节奏在后」排）。
 * 不用 Markdown、不写数字：卡面读起来是一句话，不是一份参数表。
 */
export function moodBehaviorClauses(tone: MoodTone | null | undefined): string[] {
  if (!tone) return [];
  const clauses: string[] = [];
  if (tone.direction === "heavy") clauses.push("心里压着事，话比平时更收着");
  if (tone.direction === "light") clauses.push("心里松，语气可以放轻一点");
  // A2r9（2026-11-23）：「没偏到哪去」不是「没什么可说」。
  // 旧实现只给 heavy/light/tense 三档出子句，中性档返回空数组 —— 生产卡（q4）实测
  // 「现在」块只剩「比基线还算稳」与「心里那点平静还在」，模型读完知道自己平，
  // 但不知道自己该怎么开口；D3 打分实测 1/3（只有情绪名、没有说法）。
  // 关键：这条不编强度、不写数字、不说「有点」——中性档能说的只有「不用赶」，
  // 与 heavy（收着）、light（放轻）、tense（先给结论）三者文本互不相同。
  if (tone.direction === "neutral" && !tone.tense) clauses.push("不急，话可以说得缓一点");
  if (tone.tense) clauses.push("这会儿绷着，先给结论，不铺陈");
  return clauses;
}

/** 表达档 → 一整句（没有子句时返回 null：不写空壳）。 */
export function moodBehaviorLine(tone: MoodTone | null | undefined): string | null {
  const clauses = moodBehaviorClauses(tone);
  if (clauses.length === 0) return null;
  // A5r7（2026-11-23）：tense 那条子句本身就以「这会儿」开头，整句再拼一次会输出
  // 「这会儿这会儿绷着…」。这是 neutral+tense 这种常规范式（效价没越线、唤醒越线）的
  // 真实路径：r78/r79 的回放产物 anchor 里已经出现过。只在子句没有自带时才加前缀。
  //
  // 阶段 1.5 复验（2026-11-23）：heavy + tense 同时成立时是另一条漏法 —— 子句拼成
  // 「心里压着事，话比平时更收着，这会儿绷着，先给结论，不铺陈」，首字不是「这会儿」
  // 于是又加一个前缀，得到「这会儿心里压着事…更收着，这会儿绷着…」：一句里两次。
  // 生产卡（冷冽 agt-7mcv5o01zh 的锚）实测就是这个形态。整句只允许一个「这会儿」，
  // 出现在句首；子句里后面那个直接去掉。
  const joined = clauses.join("，");
  const body = joined.startsWith("这会儿") ? joined : joined.replace(/，这会儿/gu, "，");
  return (body.startsWith("这会儿") ? "" : "这会儿") + body + "。";
}

/* ───────── 心境 × 人格 → 衰减速度（判据 2 的 D3/C 缺口：情绪必须被人格调制） ───────── */

/**
 * 心境 → 半衰期倍率。
 *
 * 为什么需要这一层：判据 2 要求「连续负面刺激后心境下拉、正面刺激后可回升」，D3 要求
 * 「同一串刺激打到两种人格，曲线在幅度/衰减/恢复上可判读地不同」。此前半衰期是常量
 * （cfg.moodHalfLifeHours = 48h，读侧夹在 36–168），两个 agent 拿到同一串刺激必然得到
 * 同一条曲线 —— 情绪没有被人格调制，D3 只能记 FAIL。
 *
 * 两条乘法腿，都是纯函数、无随机、有界：
 *   1) 唤醒腿（可选，默认关）：比基线绷得越高，衰减越快（火气不该挂两天）；比基线越消沉，拖得越久。
 *   2) 人格腿：低亲和（noBuffer，话往回缩）→ 情绪挂得久（×1.4）；
 *              高亲和（soften，先给台阶）→ 恢复得快（×0.7）。
 *      这两档取的是「同一串刺激、两种人格、恢复速度不同」这个可观测差，不是随机抖动。
 *
 * 返回值夹在 0.5–2：半衰期名义 48h，实际落在 24–96h 之间，写库前再按 36–168 夹一次。
 */
export function moodHalfLifeScale(
  mood: { arousal?: number; baselineArousal?: number } | null | undefined,
  temperament?: Pick<TemperamentParams, "noBuffer" | "soften"> | null,
  options: { arousalGain?: number } = {},
): number {
  const a = Number(mood?.arousal ?? NaN);
  const baRaw = Number(mood?.baselineArousal ?? 0.3);
  const ba = Number.isFinite(baRaw) ? baRaw : 0.3;
  // 阶段 1.5 复核（2026-11-23）：唤醒腿默认关（gain=0）。
  // 首版把它默认开成 1.2，结果 p4/p5 三个端到端用例立刻红：half_life_hours 写成 42.3、
  // 三天衰减比例从 0.320 掉到 0.2726 —— 那些租户没有声明人格，唤醒却高于基线，半衰期就自己缩了。
  // ADR-0026/0027 写的是「默认 48h、夹 36–168」，那是没被人格调制时的口径；
  // 让常量随手被唤醒改掉，等于把一条契约偷偷换成变量。所以唤醒腿改成显式开启，
  // 生产侧只有声明了人格的 agent 才走（见 worker 的 moodHalfLifeScale 调用）。
  // 口头规则：调制**只对声明了人格的 agent 生效**。没声明人格的租户，半衰期就是配置里那个
  // 48h（夹 36–168），不因当下唤醒高低而变 —— 否则「同一条心境换个人格却是两个数」的
  // 逆向情形会出现：同一个 agent 只是这轮更激动，衰减速度就变了，读侧没法复算。
  // 阶段 1.5 实测（2026-11-23）：唤醒腿与人格腿会**互相抵消** —— 负面刺激本身就抬高唤醒，
  // 冷冽（×1.4）在 arousal 0.68 / baseline 0.3 处被压回 48×1.4×0.544 = 36.6h，
  // 与甜豆的 36h 几乎相等，两个人格的下拉曲线重合（首跑 minDv -0.4773 vs -0.4773）。
  // 也就是说：加了一条「火气不该挂两天」的机制，反而把「性格不同、恢复速度不同」这个
  // 真正要证明的东西抹平了。所以默认**只保留人格腿**，唤醒腿留作显式选项（当前无人调用），
  // 等有独立证据说明「唤醒该改衰减速度」再启用。宁可少一条机制，也不要一条会吃掉主效应的机制。
  const rawGain = Number(options.arousalGain);
  const gain = Number.isFinite(rawGain) ? rawGain : 0;
  let scale = 1;
  if (Number.isFinite(a)) {
    const da = a - ba;
    scale *= Math.min(2, Math.max(0.5, 1 - gain * da));
  }
  if (temperament?.noBuffer === true) scale *= 1.4;
  if (temperament?.soften === true) scale *= 0.7;
  return Math.min(2, Math.max(0.5, Math.round(scale * 1000) / 1000));
}

export interface TemperamentViolation {
  /** 违约类别，直接进报告与按 reason 聚合。 */
  kind: "cold_softened" | "warm_cold" | "unverified_claim" | "sentence_too_long";
  /** 命中的字面（句长违约给的是实际平均句长）。 */
  matched: string;
}

function sentencesOf(text: string): string[] {
  return text
    .split(/[。！？!?\n]+/u)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** 平均句长（去空白后的字数/句数）。 */
export function avgSentenceLen(text: string): number {
  const parts = sentencesOf(text);
  if (parts.length === 0) return 0;
  const chars = parts.reduce((sum, s) => sum + s.replace(/\s/gu, "").length, 0);
  return Math.round((chars / parts.length) * 10) / 10;
}

/**
 * 回复 vs 卡面行为规格。只判「方向相反」这一件事，不做风格评分：
 *  - 冷人格出现软化词、暖人格出现冷淡词 → 违约；
 *  - 高守界人格给出无条件的「已验证/保证」→ 违约；
 *  - 平均句长超过 sentenceMax + 6（留一档余量，别把正常长句判成违约）→ 违约。
 */
export function temperamentViolations(reply: string, params: TemperamentParams): TemperamentViolation[] {
  const out: TemperamentViolation[] = [];
  const text = String(reply ?? "");
  if (text.trim() === "") return out;
  if (params.noBuffer) {
    // 用形态而不是裸子串：见 SOFT_PATTERNS 上的说明（「别急着…」是催人查清，不是给台阶）。
    for (const re of SOFT_PATTERNS) {
      const m = re.exec(text);
      if (m !== null) {
        out.push({ kind: "cold_softened", matched: m[0] });
        break;
      }
    }
  }
  if (params.soften) {
    const hit = COLD_WORDS.find((w) => text.includes(w));
    if (hit !== undefined) out.push({ kind: "warm_cold", matched: hit });
  }
  if (params.admitUnknown) {
    const hit = UNVERIFIED_CLAIMS.find((w) => text.includes(w));
    if (hit !== undefined) out.push({ kind: "unverified_claim", matched: hit });
  }
  const avg = avgSentenceLen(text);
  if (avg > params.sentenceMax + 6) {
    out.push({ kind: "sentence_too_long", matched: String(avg) });
  }
  return out;
}
