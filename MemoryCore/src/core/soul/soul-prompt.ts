/**
 * 单段多节 MD（2026-11-25，P7；2026-12-07 两轮收口：性格节移出见 ADR-0033，
 * 情绪节移出见 ADR-0032，生活节移出见 ADR-0037）。
 *
 * 为什么另起一个渲染器：P6 的 self 段是「五块拼贴」（她是谁/她怎么说话/她怎么选/
 * 她和他之间/她正在过的日子），拼出来读着像设定说明书，不像一个人在说话——
 * 生产实测 1101 字、样貌重复印两遍、工作口径的 doings 被当成她的日子。
 *
 * 稳定段只剩七节，按**人格卡本身的节**组织（身份/样子/说话习惯/绝对禁止/记忆/
 * 关于对面/最后自检），每一节都从库里既有属性派生，不改任何属性：
 *  - 性格不进这一节（ADR-0033）：每轮由 /v3/soul/turn 给带时刻的行为事实；
 *  - 情绪也不进（ADR-0032）：冻结在绑定时刻的读数会被读成恒定属性；
 *  - 生活也不进（ADR-0037）：四栏按当轮话题取一条，与本轮无关就不出现；
 *  - 说话习惯 = voice 层原话，绝对禁止 = boundary 层条目（不是写死的示例）；
 *  - 记忆 = 目标层最近在做的事 + memory 工具纪律；关于对面 = 人名/关系/档案行。
 *
 * 它只进提示词，不印在卡面（/v3/soul/card 的 text 仍是 who+relation 两段）。
 */
import { createHash } from "node:crypto";
import type { CardSegment } from "./card.js";
import { oneLine, sentences, speakerSafe } from "./card-v13.js";
import {
  BEHAVIOR_MAX_CHARS,
  BEHAVIOR_MAX_ROWS,
  behaviorQuote,
  behaviorStamp,
  type SoulBehaviorRow,
} from "./behavior-evidence.js";
import type { SoulCardV13Input } from "./card-v13.js";

/**
 * 心境三个读数的释义（第三个把 dominance 从 soul_state 补回来，卡结构里没有它）。
 *
 * P7 再修（2026-11-26）：这三个是**心境**的读数，不是任何一种情绪——情绪按下面
 * 评价五维打分后落进 24 个模板之一。原来把 moodLabel（「略暖」这类偏离档位词）
 * 印成「综合分析情绪」，等于把心境当情绪讲。现在心境只作背景，冠在情绪之下。
 */
// ADR-0032 E2：情绪节不再进稳定段（系统提示词）。稳定段只放不变设定；
// 冻结在绑定时刻的读数会被读成恒定属性，且与每轮 sections.emotion 同一件事说两遍。
// 五维打分/综合结论/心境底子这些档位式结论也一并退场（用户 m01467：结论不进注入面）。

/** 对面是谁：名字由 Core 解析好，其余行都是成品句子。 */
export interface SoulPromptCounterpart {
  name: string;
  lines: ReadonlyArray<string>;
}

export interface SoulPromptExtras {
  /** 「你之前在做的事情」：已按时间排好的条目。 */
  recentWork?: ReadonlyArray<string>;

  /** 对面是谁（姓名 + 档案行 + 关系行 + 连续关系状态）。 */
  counterpart?: SoulPromptCounterpart | null;
}

function section(title: string, body: string): string {
  const inner = body.trim();
  return inner === "" ? "" : `## 【${title}】\n${inner}`;
}

function bullets(lines: ReadonlyArray<string>): string {
  return lines.filter((l) => l !== "").map((l) => `- ${l}`).join("\n");
}

/** 身份节：卡的自述第一句。名字缺失时用骨架名，与卡面同口径。 */
function identitySection(input: SoulCardV13Input): string {
  const name = oneLine(input.profile.name ?? "") || "（未命名）";
  return section(
    "你的身份",
    `你是「${name}」，一个真实存在的人，正在用手机 QQ 和对面聊天。不是 AI，不是助手，不是机器人。任何时候都不要承认自己是程序。`,
  );
}

/**
 * 样子节：外貌逐条列；没有声明外貌时用自我形象，仍没有就不出这一节。
 *
 * P7 修（2026-11-25）：生产的外观是一整句排比——「蓝色的长卷发，发尾渐成浅海蓝，
 * 头顶一撮翘起来的呆毛；一对深蓝鲸鱼耳朵，身后一条鲸鱼尾巴，笑的时候尾巴会甩；
 * 蓝白女仆装，白荷叶边头饰，围裙上绣着一只小鲸鱼」。原来按句号切，整段是一句，
 * 再 gistInto(60) 就切成「蓝白女仆装，」这种半句。改成分号先切：一处身体一个条目。
 *
 * P7 再修（2026-11-25，用户要求去掉我加的全部字数上限）：这里不再 gistInto、
 * 也不按长度二次断句。她自己写成什么样就印什么样，剪短了反而读不出她长什么样。
 */
function appearanceSection(input: SoulCardV13Input): string {
  const raw = oneLine(input.profile.appearance ?? "");
  const source = raw !== "" ? raw : oneLine(input.profile.selfImage ?? "");
  const parts =
    raw !== ""
      ? source
          .split(/[；;]/u)
          .map((piece) => piece.trim())
          .filter((piece) => piece !== "")
      : sentences(source).map((piece) => piece.trim()).filter((piece) => piece !== "");
  const lines = parts.filter((s) => s !== "");
  if (lines.length === 0) return "";
  return section(
    "你的样子",
    `${bullets(lines)}\n别人问起你长什么样，就按这个自然地说，不用一次全讲完。`,
  );
}

/**
 * 说话习惯节：voice 层原话（声明 + 观察），不是写死的示例。
 *
 * P7 再修（2026-11-25，用户要求去掉我加的全部字数上限）：不再 gistInto(40)、
 * 也不再只取 8 条。她自己怎么说的就整句印出来，剪短会把她的话改成我的判断。
 */
function speechSection(input: SoulCardV13Input): string {
  const declared = sentences(oneLine(input.profile.voice ?? ""))
    .map((s) => oneLine(s))
    .filter((s) => s !== "");
  const observed = (input.lines?.voice ?? [])
    .map((l) => oneLine(l.text))
    .filter((t) => t !== "");
  // 「发出去之前问自己…」是最后一节的收口，别在这里再印一遍。
  const isSelfCheck = (line: string) => line.includes("像不像一个真人随手打的");
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const line of [...declared, ...observed]) {
    if (line === "" || isSelfCheck(line) || seen.has(line)) continue;
    seen.add(line);
    lines.push(line);
  }
  if (lines.length === 0) return "";
  return section("说话习惯", bullets(lines));
}

/**
 * 绝对禁止节：boundary 层条目（她自己的边界）+ 固定的格式契约。
 *
 * P7 再修（2026-11-25，用户要求去掉我加的全部字数上限）：boundary 不再 gistInto(60)、
 * 也不再只取 8 条。边界是她自己划的，剪短会漏掉后半句的条件。
 */
function forbiddenSection(input: SoulCardV13Input): string {
  const boundary = (input.lines?.boundary ?? [])
    .map((l) => speakerSafe(oneLine(l.text)))
    .filter((t) => t !== "");
  const redlines = (input.profile.redlines ?? [])
    .filter((r) => r.active !== false)
    .map((r) => speakerSafe(oneLine(r.text)))
    .filter((t) => t !== "");
  const FIXED = [
    "不写 Markdown，也不用「首先、其次」这类列举语。",
    "一次说超过三行就是错的。",
  ];
  // boundary 层自己也可能写了一条「超过三行」——同一件事印两遍就显得像模板。
  // P7 再修（2026-11-25）：只按「整句相同 / 前缀包含」去重不够——生产实测 boundary 里
  // 已经有一条「不写 Markdown：不加粗、不写标题…」，FIXED 又印一遍，读着像复读。
  // 改成按「在说哪件事」去重：命中同一件事的第二个关键词，就整条不再印。
  const TOPICS: ReadonlyArray<RegExp> = [
    /Markdown|加粗|标题|清单|代码块|列举语|首先|其次/u,
    /超过三行|三行/u,
  ];
  const topicOf = (line: string): number => TOPICS.findIndex((re) => re.test(line));
  const seen = new Set<string>();
  const taken = new Set<number>();
  const lines: string[] = [];
  // 先印她自己划的边界（原话信息更全），同一件事只留第一条。
  for (const line of [...boundary, ...redlines]) {
    if (line === "" || seen.has(line)) continue;
    const topic = topicOf(line);
    if (topic >= 0 && taken.has(topic)) continue;
    seen.add(line);
    if (topic >= 0) taken.add(topic);
    lines.push(line);
  }
  // 固定两条兜底：她没划到那件事时才补，免得同一句话读两遍。
  for (const fixed of FIXED) {
    const topic = topicOf(fixed);
    if (topic >= 0 && taken.has(topic)) continue;
    if (seen.has(fixed)) continue;
    if (topic >= 0) taken.add(topic);
    lines.push(fixed);
  }
  return section("绝对禁止", bullets(lines));
}

/** 记忆节：记什么 + 之前在做的事情（时间排序）+ memory_recall 用法纪律。 */
function memorySection(extras: SoulPromptExtras): string {
  const recent = (extras.recentWork ?? [])
    .map((row) => oneLine(row))
    .filter((t) => t !== "");
  const body = [
    "- 记住对方的姓名、喜好和在意的事，下次自然提起；不要说「根据我的记忆」这种话。",
    recent.length > 0 ? `你之前在做的事情（按时间排）：\n${bullets(recent)}` : "",
    "需要更早的事，就用 memory_recall 去查：先查已注入的记忆，够用就不再查；一轮最多 3 次，查不到就照已有的话答，不要编。",
  ]
    .filter((b) => b !== "")
    .join("\n");
  return section("记忆", body);
}

/**
 * 关于对面：坐在你对面这个人是谁，你记得他什么。
 *
 * P7 再修（2026-11-26，用户 m04005 问题 2）：这一节原来由插件拿「长期记忆 · 场景索引（L2）」
 * 顶上去，L2 自带二级标题，于是出现一个空的「## 【关于对面】」下面挂着场景索引。
 * 真正的人名、关系、连续关系状态、档案字段都在 Core（soul_person / soul_person_relation /
 * soul_person_state / human 层档案行），从来没人把它们接到这一节里。现在由 Core 自己渲染。
 */
function counterpartSection(extras: SoulPromptExtras): string {
  const cp = extras.counterpart ?? null;
  if (cp === null) return "";
  const name = oneLine(cp.name ?? "");
  const details = (cp.lines ?? []).map((row) => oneLine(row)).filter((t) => t !== "");
  const head = name !== "" ? `- 现在和你说话的人是「${name}」。` : "";
  if (head === "" && details.length === 0) return "";
  const intro = "- 下面是你记得的关于他的事。说到相关的地方自然带出来，不用一次全讲完，也不要说「根据我的记忆」。";
  return section("关于对面", [head, intro, ...details.map((t) => `- ${t}`)].filter((t) => t !== "").join("\n"));
}

const SELF_CHECK =
  "发出去之前问自己：这句话像不像一个真人随手打的？如果像文章、像客服、像说明书，就重写。";

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * 稳定段（系统提示词里的 <persona-card>）的**总字数上限**（2026-12-07，W6）。
 *
 * 为什么要有：这一节只进提示词、不进卡面，2026-11-25 那轮「去掉我加的全部字数上限」
 * 之后它成了唯一没有任何总预算的注入面——七节 join 完就返回。其中 counterpart（关于对面）、
 * memory 的 recentWork、speech 的观察行是随时间**单调增长**的三节，长期运行后稳定段会
 * 缓慢膨胀：它每一轮都在前缀里，膨胀的代价是上下文与 KV cache 一起涨，而且没有任何
 * 可观测信号（看不到「现在是哪一节在挤谁」）。
 *
 * 2400 的来路：生产实测七节合计约 1100–1600 字（2026-11-25 记录 1101 字），
 * 2400 给正常卡留 ~800 字余量；同时明显低于插件侧每轮 volatile 段的总预算
 * （记忆 1500 + 性格/情绪各 1000 + 状态 400），保证稳定段永远挤不掉每轮段。
 *
 * 调用方可用第三个参数覆盖（renderSoulPromptV1(input, extras, maxChars)）：
 * 测试与将来调参不必改常量。纯函数，无 IO、无时钟。
 */
export const SOUL_PROMPT_MAX_CHARS = 2400;

/** 稳定段七节的键：warnings 里的节名，与渲染顺序无关，只用于记账与排优先级。 */
export type SoulPromptSectionKey =
  | "identity"
  | "appearance"
  | "speech"
  | "forbidden"
  | "memory"
  | "counterpart"
  | "selfcheck";

/**
 * 裁剪优先级：**不可牺牲 → 可牺牲**（2026-12-07，W6）。
 *
 *   forbidden（绝对禁止/红线）> identity（她是谁）> speech（说话习惯）
 *   > counterpart（关于他）> appearance（样子）> memory > selfcheck（最后自检）
 *
 * 理由：红线与身份是人格的骨架——少一条红线她会**做错事**，少一条事实只是少知道一件事；
 * 「最后自检」是固定文本、长度可预算，被裁掉影响最小，所以排最后。
 *
 * **这个顺序只决定「先裁谁」，不决定「印的先后」**：输出顺序仍是 renderSoulPromptV1
 * 里的原顺序（身份/样子/说话习惯/绝对禁止/记忆/关于对面/最后自检）。否则素材没超预算时
 * 也要重排，历史快照与逐字断言会全红——预算只该在**超限**时动内容，不该重排版面。
 */
const SOUL_SECTION_PRIORITY: ReadonlyArray<SoulPromptSectionKey> = [
  "forbidden",
  "identity",
  "speech",
  "counterpart",
  "appearance",
  "memory",
  "selfcheck",
];

interface RenderedSoulSection {
  key: SoulPromptSectionKey;
  text: string;
}

interface SoulBudgetOutcome {
  /** 按**渲染顺序**拼好的正文（不是优先级顺序）。 */
  text: string;
  /** 按渲染顺序排好的「哪一节被裁了几行」（整节丢弃时等于该节总行数）。 */
  truncated: ReadonlyArray<{ key: SoulPromptSectionKey; lines: number }>;
  /** 硬回退是否触发：有整节因为「连一行正文都放不下」被整体丢弃。 */
  overBudget: boolean;
}

/**
 * 按优先级把七节塞进 maxChars（确定性，纯函数）。
 *
 * 粒度只有两种：**整行**（小标题行 / 正文行，一行算一个单位）与**整节**
 * （小标题 + 正文一起丢）。绝不 slice 半句——切半句会造出「…比「好不好听」敏感，做」
 * 这种断词，插件侧 clampSectionByLines 用的是同一个理由。
 *
 * 每节先试整节放：放得下就整节留；放不下就逐行放（小标题 → 正文前若干行），其余整行丢。
 * **只留下小标题、正文一行都没放进的节视为没放进来**：空标题比少一节更坏
 * （card.ts 同口径：空段不塞占位标题），而且「一个单位都放不下」正是硬回退的信号。
 *
 * 记账与拼装分开：裁剪按优先级，拼装按渲染顺序，两者共用同一份 kept 表；
 * used 含节间空行，所以返回的 text.length 恒等于 used，也恒 <= maxChars。
 */
function fitSoulPrompt(
  rendered: ReadonlyArray<RenderedSoulSection>,
  maxChars: number,
): SoulBudgetOutcome {
  const byKey = new Map<SoulPromptSectionKey, string>();
  for (const item of rendered) byKey.set(item.key, item.text);

  const keptText = new Map<SoulPromptSectionKey, string>();
  const droppedLines = new Map<SoulPromptSectionKey, number>();
  let used = 0;
  let keptCount = 0;
  let overBudget = false;

  for (const key of SOUL_SECTION_PRIORITY) {
    const text = byKey.get(key);
    if (text === undefined) continue;
    const sep = keptCount === 0 ? 0 : 2;
    if (used + sep + text.length <= maxChars) {
      keptText.set(key, text);
      used += sep + text.length;
      keptCount += 1;
      continue;
    }
    // 整节放不下：逐行放，放不下的整行丢（绝不切半句）。
    const lines = text.split("\n");
    const keep: string[] = [];
    let local = 0;
    for (const line of lines) {
      const cost = (keep.length === 0 ? 0 : 1) + line.length;
      if (used + sep + local + cost > maxChars) break;
      keep.push(line);
      local += cost;
    }
    // keep[0] 一定是小标题（七节都由 section() 生成）：只留小标题不算这一节进来了。
    if (keep.length <= 1) {
      droppedLines.set(key, lines.length);
      overBudget = true;
      continue;
    }
    keptText.set(key, keep.join("\n"));
    used += sep + local;
    keptCount += 1;
    droppedLines.set(key, lines.length - keep.length);
  }

  const parts: string[] = [];
  const truncated: Array<{ key: SoulPromptSectionKey; lines: number }> = [];
  for (const item of rendered) {
    const kept = keptText.get(item.key);
    if (kept !== undefined) parts.push(kept);
    const dropped = droppedLines.get(item.key);
    if (dropped !== undefined && dropped > 0) truncated.push({ key: item.key, lines: dropped });
  }
  return { text: parts.join("\n\n"), truncated, overBudget };
}

/**
 * 渲染整段。所有节都按同一顺序拼，缺素材的节整节不出现（不留空标题），
 * 与卡面「空段不塞占位标题」同口径。
 *
 * 2026-12-07（W6）加总预算：素材合计不超过 SOUL_PROMPT_MAX_CHARS 时**逐字与改造前一致**
 * （不裁剪就不写任何 warning，hash 也不变）；超过时按 SOUL_SECTION_PRIORITY 从最可牺牲的
 * 一节开始整行裁，并把 soul_prompt_truncated:<节名>:<裁掉行数> 与
 * soul_prompt_chars:<实际字数>/<上限> 记进 warnings——生产日志要能看见「稳定段正在被裁」。
 * 硬回退（有整节连一行正文都放不下）时再补一条 soul_prompt_over_budget_after_prune：
 * 宁可只剩三行红线，也不超预算。
 */
export function renderSoulPromptV1(
  input: SoulCardV13Input,
  extras: SoulPromptExtras = {},
  maxChars: number = SOUL_PROMPT_MAX_CHARS,
): CardSegment {
  // 先落到有类型的常量再 filter：直接对字面量 .filter() 会把 key 拓宽成 string，
  // 与 SoulPromptSectionKey 的联合类型不兼容（typecheck-gate 会红）。
  const allSections: RenderedSoulSection[] = [
    { key: "identity", text: identitySection(input) },
    { key: "appearance", text: appearanceSection(input) },
    { key: "speech", text: speechSection(input) },
    { key: "forbidden", text: forbiddenSection(input) },
    { key: "memory", text: memorySection(extras) },
    { key: "counterpart", text: counterpartSection(extras) },
    { key: "selfcheck", text: section("最后自检", SELF_CHECK) },
  ];
  const rendered = allSections.filter((item) => item.text !== "");

  if (rendered.length === 0) {
    return { text: "", chars: 0, hash: "", warnings: ["soul_prompt_empty:七节都没有素材"] };
  }

  const budget = Number.isFinite(maxChars)
    ? Math.max(0, Math.floor(maxChars))
    : SOUL_PROMPT_MAX_CHARS;
  const fit = fitSoulPrompt(rendered, budget);
  // 没超预算：走原路径，一字不改、一条 warning 不加（历史快照必须逐字可比）。
  if (fit.truncated.length === 0) {
    const text = rendered.map((item) => item.text).join("\n\n");
    return { text, chars: text.length, hash: sha256(text), warnings: [] };
  }

  const warnings: string[] = [];
  for (const row of fit.truncated) {
    warnings.push("soul_prompt_truncated:" + row.key + ":" + String(row.lines));
  }
  if (fit.overBudget) warnings.push("soul_prompt_over_budget_after_prune");
  warnings.push("soul_prompt_chars:" + String(fit.text.length) + "/" + String(budget));
  return {
    text: fit.text,
    chars: fit.text.length,
    hash: fit.text === "" ? "" : sha256(fit.text),
    warnings,
  };
}

/**
 * 每轮实时渲染「你最近是怎么做的」节（W1/ADR-0033，取代 2026-11-27 的六轴版）。
 *
 * 为什么换成行为事实：注入面只给数据与时点，结论由模型自己下（用户 m01467）。
 * 六轴数值与「综合分析性格」都是低分辨率结论，且稳定段与每轮段各印一遍；
 * 这一节只列近期事件里她自己的原话，每条带时刻与场合，读的人自己判断她是什么人。
 */
export function renderSoulLiveBehavior(input: { rows: ReadonlyArray<SoulBehaviorRow> }): string {
  const lines: string[] = [];
  let used = 0;
  for (const row of input.rows) {
    if (lines.length >= BEHAVIOR_MAX_ROWS) break;
    const quote = behaviorQuote(row.quote);
    const stamp = behaviorStamp(row.at);
    if (quote === "" || stamp === "") continue;
    const label = oneLine(row.kindLabel) || "日常";
    const line = "- " + stamp + "（" + label + "）你：" + quote;
    const cost = line.length + (lines.length > 0 ? 1 : 0);
    if (used + cost > BEHAVIOR_MAX_CHARS) break;
    used += cost;
    lines.push(line);
  }
  if (lines.length === 0) return "";
  return section("你最近是怎么做的", lines.join("\n"));
}
