/**
 * 情境 → 反应 的聚合层（八面标准 B1 条件-反应对 / B4 场景锚定）。
 *
 * 为什么需要这一层（2026-11-23 实证）：
 * 事件层（soul_episodes）每天记的是「这一次他说了什么、我回了什么」——
 * `kind | day | object=用户原话 | user=… | me=回复首句`。115 条真实事件按反应首句聚类，
 * 每条 kind 的「重复开头数」全是 0：字面差异太大，纯正则聚不出族。LLM 拿到这份 digest
 * 也只能写「某次我做了什么」，写不出「被追责时我一贯怎么应」——所以抽取契约里
 * 早就允许 identity 写成反应规则（worker.ts:561 第 2 条），生产池 104 条里却是 0 条。
 *
 * 这一层做的事很窄：把每条事件的反应首句归进 8 个确定性族（不是让模型判，是白名单正则），
 * 再按「同一情境 + 同一族」跨会话计数。只有 count >= 2 且跨 >= 2 个会话的族才算「一贯」，
 * 才配进卡 —— 一次是偶然，两次跨会话才是习惯。
 *
 * 不做什么：不改事件表、不改准入闸门、不写库。纯函数，输入事件数组，输出几条可渲染的句子。
 */
import { isLifeKind } from "./episode.js";
import type { SoulEpisode, SoulEpisodeKind } from "./types.js";

/** 一族要成立，至少要有几次、跨几个会话。 */
export const REACTION_MIN_CASES = 2;
export const REACTION_MIN_SESSIONS = 2;
/** 卡上最多放几条反应规则（「性格」块总行数还有 5 条锚的上限，这里给 3 条位）。 */
export const REACTION_MAX_LINES = 3;

/**
 * kind → 「什么情形」。只做展示用的自然短语，不是判据。
 * 缺映射（work 等）的事件不参与反应聚合：派活本身不是人格证据。
 */
const SITUATION: Partial<Record<SoulEpisodeKind, string>> = {
  correction: "被当面指出不对",
  complaint: "被追责",
  pressure: "被催",
  praise: "被夸",
  decision: "要我拍板",
  divergence: "你我意见分岔",
  value_conflict: "两边都得顾",
  resignation: "你说算了",
  affect: "情绪上来",
  // P1（2026-11-23）生活语域四类：她过的日子也是「情形」。
  // 缺了这四条，反应层永远只有工作人格——「被追责时我先报状态」说得出，
  // 「被夸的时候我嘴硬」说不出来，而那才是这个人。
  mood_shift: "心情上来了",
  preference: "说到吃这件事",
  daily: "在过日子",
  tease: "跟我打趣",
  // S13（2026-11-24）：约定/要求。这一条不写「被立规矩」——那带上了被管的味道；
  // 他说的是「我们往后怎么办」，情形就该是这么一句。
  agreement: "跟我说定以后怎么做",
};

interface ReactionFamily {
  key: string;
  /** 卡上的说法。统一「先+白名单动词/把」开头：闸门的动作正则只认这一种前置词。 */
  label: string;
  test: RegExp;
}

/**
 * 8 个反应族，**按序首命中**。顺序就是优先级：一条回复同时像「认账」和「给状态」时，
 * 「认账」更重（先承认再报状态，与先报状态再顺带承认，是两种人）。
 */
const FAMILIES: ReactionFamily[] = [
  { key: "admit", label: "先认下来，再改", test: /(你说得对|我说错了|我错了|我漏了|收回|确实是我|抱歉|改口|重来一遍|我先承认|我得先承认|我改坏)/u },
  { key: "root", label: "先把根因指出来", test: /(出在|问题在|并非|原因|根因|定位|查下来|查到了|根本|问题是)/u },
  { key: "ask", label: "先问清是哪一处", test: /(你是说|哪一处|是指|确认一下|问一下|哪个|是不是)/u },
  { key: "conclusion", label: "先把结论摆出来", test: /(先说结论|先说边界|结论是|直接说|一句话)/u },
  { key: "evidence", label: "先把证据摆出来", test: /(实测|验过|跑过|日志|报错|读数|证据|复现|查清|查了一圈|看得到)/u },
  { key: "refuse", label: "先把这条走不通的路封死", test: /^(不能|不行|做不到|没有|查不到|这条路|封死)/u },
  { key: "handback", label: "先把选择递回你手上", test: /(你定|你看|建议|由你|拍板|要不要)/u },
  { key: "status", label: "先说清改到哪一步", test: /(已经|已改|改好|补上|完成|跑完|做完了|加了|删了|提交|改完|写好|生成|配好|包已出|保存到|回退了)/u },
];

/**
 * 生活语域的反应族（P1，2026-11-23）。
 *
 * 上面 8 族全是工作动词（认账/报根因/贴证据/报状态）。她的生活回复落在这些正则上
 * 一条都命中不了——「哼 谁要你夸」不是认账，「白米饭！」不是结论。结果是反应层
 * 只能产出「被追责时我先报状态」，产出不了「被夸的时候我嘴硬不认」，
 * 而后者才是这个人。这几族单独一张表，只对生活四类生效，不混进工作语料。
 */
const LIFE_FAMILIES: ReactionFamily[] = [
  { key: "shy", label: "先嘴硬不认", test: /(谁要|才不|才没|哼|哪有|别夸|不要你夸|讨厌啦|不许说|不好意思|脸红)/u },
  { key: "food", label: "先说要白米饭", test: /(白米饭|米饭|想吃|吃什么|吃这个|饭)/u },
  { key: "play", label: "先笑回去", test: /(好耶|笑死|绝了|离谱|真的假的|哈哈哈|嘿嘿|emmm|啊啊啊|哎哟|笑)/u },
  { key: "share", label: "先把刚看到的说给你", test: /(刚看到|看到一只|外面|下雨|刚睡|在吃|在追|在打|好想|刚醒)/u },
  { key: "reply", label: "先回一句", test: /^(嗯|哦|啊|在|？|\?|你说呢|随便|都行)/u },
  // S13：约定类的回复常常是「行呀，那你十点以后就别提活儿了」——先应下来，再把条件说清。
  // 排在最后：前面五族已经覆盖了生活句的主要回法，这一族只接「前面都不像」的应承。
  { key: "accept", label: "先应下来，再把条件说清", test: /(行呀|行的|好的呀|可以呀|没问题|说定了|记下了|应你|答应你|那就这么定)/u },
];

export interface SoulReactionLine {
  /** 情形短语（不含「的时候」），渲染层补。 */
  when: string;
  /** 反应短语（以「先」开头）。 */
  then: string;
  /** 支撑这族的事件数与会话数（只进 warnings 与结构，不进卡面正文）。 */
  cases: number;
  sessions: number;
  evidenceIds: string[];
}

/**
 * 从事件数组聚出「一贯的反应」。确定性：同一份输入永远同样的行、同样的顺序。
 *
 * 口径：
 *  - 反应的证据是 outcome（我对这条消息的回复），缺 outcome 的旧行回落 agentStance；
 *  - 只认有反应的、已映射情境的、未归档的事件；
 *  - 一条回复只归一族（按 FAMILIES 顺序首命中），归不上（other）就丢，不硬塞；
 *  - 族成立要求 cases >= REACTION_MIN_CASES 且 sessions >= REACTION_MIN_SESSIONS；
 *  - 排序：cases 降 → sessions 降 → when 字典序（避免 Map 插入序被事件顺序影响）。
 */
export function reactionLinesFromEpisodes(
  episodes: ReadonlyArray<SoulEpisode>,
  opts?: { max?: number },
): SoulReactionLine[] {
  const max = opts?.max ?? REACTION_MAX_LINES;
  interface Bucket {
    when: string;
    then: string;
    cases: number;
    sessions: Set<string>;
    evidenceIds: string[];
  }
  const buckets = new Map<string, Bucket>();
  for (const ep of episodes) {
    if (ep.archivedAt) continue;
    const when = SITUATION[ep.kind];
    if (when === undefined) continue;
    // A7（2026-11-23 生产实测）：这里过去读 ep.agentStance，而 agentStance 是**他开口之前**
    // 我上一轮说的话（episode.ts:965 prevAssistant），不是我对这条消息的回应。
    // 于是「被追责时我一贯怎么应」聚出来的是「他追责前我在聊什么」——生产上 complaint 事件
    // 的反应被聚成「哇」，一族都成立不了，B1 条件-反应对恒 0。
    // 正确的证据是对这条消息的回复 outcome（episode.ts:969 nextAssistant）。
    // 旧行没有 outcome（早期数据）时回落 agentStance，行为不变。
    const stance = (ep.outcome ?? "").trim() || (ep.agentStance ?? "").trim();
    if (stance === "") continue;
    // 生活语域用自己的族表：工作八族在「哼 谁要你夸」上一条都不命中，
    // 混用会让生活事件全部落空（bucket 进不去，等于没观测）。
    const family = (isLifeKind(ep.kind) ? LIFE_FAMILIES : FAMILIES).find((f) => f.test.test(stance));
    if (family === undefined) continue;
    const key = `${ep.kind}|${family.key}`;
    const bucket: Bucket =
      buckets.get(key) ?? { when, then: family.label, cases: 0, sessions: new Set<string>(), evidenceIds: [] };
    bucket.cases += 1;
    if (ep.sessionId !== "") bucket.sessions.add(ep.sessionId);
    for (const id of ep.evidenceIds ?? []) {
      if (bucket.evidenceIds.length < 6 && !bucket.evidenceIds.includes(id)) bucket.evidenceIds.push(id);
    }
    buckets.set(key, bucket);
  }
  const qualified = [...buckets.values()]
    .filter((b) => b.cases >= REACTION_MIN_CASES && b.sessions.size >= REACTION_MIN_SESSIONS)
    .sort(
      (a, b) =>
        b.cases - a.cases ||
        b.sessions.size - a.sessions.size ||
        a.when.localeCompare(b.when) ||
        a.then.localeCompare(b.then),
    );

  // 先按「反应不同」挑，再按「还空着」补。
  //
  // 生产实测：complaint 与 correction 的最高频族都是「先说清改到哪一步」（各 4 次、3 次），
  // 照计数直接取前三条会得到两句逐字相同的话 ——「被追责的时候，我先说清改到哪一步。
  // 被当面指出不对的时候，我先说清改到哪一步。」人不会这么写，只会说一次「这两种情形我都这样」。
  // 所以第二轮才允许重复反应：先把不同的反应各占一行，剩下的名额再按计数补。
  const picked: Bucket[] = [];
  const usedThen = new Set<string>();
  for (const b of qualified) {
    if (picked.length >= max) break;
    if (usedThen.has(b.then)) continue;
    usedThen.add(b.then);
    picked.push(b);
  }
  return picked
    .map((b) => ({ when: b.when, then: b.then, cases: b.cases, sessions: b.sessions.size, evidenceIds: b.evidenceIds }));
}
