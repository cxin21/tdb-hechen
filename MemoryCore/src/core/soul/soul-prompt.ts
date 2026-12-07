/**
 * 单段多节 MD（2026-11-25，P7；2026-12-07 起性格节移出，见 ADR-0033）。
 *
 * 为什么另起一个渲染器：P6 的 self 段是「五块拼贴」（她是谁/她怎么说话/她怎么选/
 * 她和他之间/她正在过的日子），拼出来读着像设定说明书，不像一个人在说话——
 * 生产实测 1101 字、样貌重复印两遍、工作口径的 doings 被当成她的日子。
 *
 * 这一段换口径：按**人格卡本身的节**组织（身份/样子/性格/说话习惯/绝对禁止/
 * 情绪/生活/记忆/最后自检），每一节都从库里既有属性派生，不改任何属性：
 *  - 性格不再进这一节（ADR-0033）：每轮由 /v3/soul/turn 给带时刻的行为事实；
 *  - 说话习惯 = voice 层原话，绝对禁止 = boundary 层条目（不是写死的示例）；
 *  - 情绪 = valence/arousal/dominance 现值与基线，加综合标签与底子行；
 *  - 生活 = soul_agent_life 四栏，记忆 = 目标层最近在做的事 + memory 工具纪律。
 *
 * 它只进提示词，不印在卡面（/v3/soul/card 的 text 仍是 who+relation 两段）。
 */
import { createHash } from "node:crypto";
import type { CardSegment } from "./card.js";
import { oneLine, sentences, speakerSafe } from "./card-v13.js";
import type { AxisVector } from "./traits.js";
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

/** 一条真情绪的五维读数（soul_emotions.dimensions_json 的现成形状）。 */
export interface SoulPromptAppraisal {
  goalRelevance?: number | null;
  expectationViolation?: number | null;
  control?: number | null;
  normCompatibility?: number | null;
  /** 第五维是枚举归因，不是分数。 */
  agency?: string | null;
}

/** 对面是谁：名字由 Core 解析好，其余行都是成品句子。 */
export interface SoulPromptCounterpart {
  name: string;
  lines: ReadonlyArray<string>;
}

export interface SoulPromptExtras {
  /** 六轴当前值（soul_trait_state 现值优先，没有行才用 traits 种子态）。 */
  axes?: AxisVector | null;

  /** 「你之前在做的事情」：已按时间排好的条目。 */
  recentWork?: ReadonlyArray<string>;

  /** 对面是谁（姓名 + 档案行 + 关系行 + 连续关系状态）。 */
  counterpart?: SoulPromptCounterpart | null;
}

function num(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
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


/** 生活节：soul_agent_life 四栏逐条，不把工作口径的 doings 写成她的日子。 */
function lifeSection(input: SoulCardV13Input): string {
  const observed = input.profile.lifeObserved;
  const lines: string[] = [];
  // boundary 层的原话别在「生活」里再印一遍：生产实测 dislikes 里装的是
  // 「库的钥匙往外递，这个真不行」这种工作红线，印在「受不了」下面读着像生活禁忌。
  const boundaries = (input.lines?.boundary ?? [])
    .map((l) => oneLine(l.text))
    .filter((t) => t !== "");
  // 两条原话措辞常常不同（「库的钥匙往外递，这个真不行」对「库的钥匙不往外递，谁来问都一样」），
  // 所以不能整串包含，要看最长公共子串够不够长——8 字以上就算同一件事。
  const longestCommon = (a: string, b: string): number => {
    let best = 0;
    for (let i = 0; i < a.length; i += 1) {
      for (let j = i + best + 1; j <= a.length; j += 1) {
        if (b.includes(a.slice(i, j))) best = j - i;
        else break;
      }
    }
    return best;
  };
  const isBoundary = (text: string) =>
    boundaries.some((b) => Math.max(longestCommon(text, b), longestCommon(b, text)) >= 8);
  const stripPrefix = (text: string) =>
    text.replace(/^(?:我)?(?:最)?(?:喜欢|爱|爱吃|受不了|反感|平常|通常|一般)/u, "").trim();
  // 观察层里混着抽取时带上的口头尾巴（「…很治愈，投这个」），它不是她的日子。
  const stripNote = (text: string) => text.replace(/[，,](?:投这个|投它|就这个|这个好)[。！…]*$/u, "").trim();
  // 生活节不收工作口径：库里这些行是抽取时连工作一起收进来的（「库的钥匙往外递」
  // 「代码测试部署」），印在「生活」下面读着像工作日报。判据只认明确的词，不猜。
  const WORKISH =
    /(?:代码|部署|数据库|补丁|报表|分支|编译|接口|需求|上线|客户|评审|提交|版本|脚本|测试|重构|日志|配置|库的钥匙|仓库)/u;
  // 一条「喜欢」里常带转折（「喜欢白米饭；菜太多盖住饭会嫌弃」），拆开后后半句是雷点。
  const isDislike = (text: string) => /(?:会嫌弃|受不了|不喜欢|讨厌|烦|受不了)/u.test(text);
  const push = (prefix: string, rows: ReadonlyArray<string> | undefined) => {
    // 同一栏里的两条常常是同一件事的两种说法（「白米饭，没有之一」对「白米饭配热汤，很治愈」），
    // 开头的实词一样就先留一条：不然「喜欢」下面会连着两行都以「白米饭」起头。
    const heads: string[] = [];
    for (const row of rows ?? []) {
      // 一条观察里常有「；」接的两句（「白米饭，没有之一；菜太多盖住饭会嫌弃」），
      // 拆成两条才读得清是两件事。
      const pieces = oneLine(row)
        .split(/[；;]/u)
        .map((piece) => stripNote(stripPrefix(piece.trim())))
        .filter((piece) => piece !== "");
      for (const piece of pieces) {
        if (isBoundary(piece) || WORKISH.test(piece)) continue;
        const head = piece.slice(0, 3);
        if (head.length >= 3 && heads.some((h) => h === head)) continue;
        const text = piece;
        if (text === "") continue;
        if (head.length >= 3) heads.push(head);
        const label = prefix === "喜欢：" && isDislike(piece) ? "受不了：" : prefix;
        const line = `- ${label}${text}`;
        if (!lines.includes(line)) lines.push(line);
      }
    }
  };
  push("喜欢：", observed?.likes);
  push("受不了：", observed?.dislikes);
  push("平常：", observed?.routine);
  // 设定栏（表单声明）优先于观察层，两边都缺才不出行。
  if (lines.length === 0) {
    push("喜欢：", input.profile.likes ? [input.profile.likes] : undefined);
    push("受不了：", input.profile.dislikes ? [input.profile.dislikes] : undefined);
    push("平常：", input.profile.routine ? [input.profile.routine] : undefined);
  }
  if (lines.length === 0) return "";
  // P7（2026-11-25）：doings 不进这一节。生产实测它装的是工作口径
  //（「P5 三层已经做完了」「写模拟脚本」），印在「生活」下面读着像工作日报；
  // 它改由【记忆】节的「你之前在做的事情」承担，那一节本来就是讲在弄什么的。
  const body = [
    lines.join("\n"),
    "这些是你自己的日子。提到吃饭、发消息、出门的时候自然带出来，不用每次都讲。",
  ].join("\n");
  return section("你的生活", body);
}

/** 记忆节：记什么 + 之前在做的事情（时间排序）+ memory_recall 用法纪律。 */
function memorySection(input: SoulCardV13Input, extras: SoulPromptExtras): string {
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
 * 渲染整段。所有节都按同一顺序拼，缺素材的节整节不出现（不留空标题），
 * 与卡面「空段不塞占位标题」同口径。
 *
 * P7 再修（2026-11-25，用户要求去掉我加的全部字数上限）：不再有 6000 字硬顶，
 * 也不再从尾部截断。各节都按素材原样出，长了就是她的卡长。
 */
export function renderSoulPromptV1(
  input: SoulCardV13Input,
  extras: SoulPromptExtras = {},
): CardSegment {
  const warnings: string[] = [];
  const sections = [
    identitySection(input),
    appearanceSection(input),
    speechSection(input),
    forbiddenSection(input),
    lifeSection(input),
    memorySection(input, extras),
    counterpartSection(extras),
    section("最后自检", SELF_CHECK),
  ].filter((s) => s !== "");

  const text = sections.join("\n\n");
  if (text === "") {
    return { text: "", chars: 0, hash: "", warnings: [...warnings, "soul_prompt_empty:八节都没有素材"] };
  }
  return { text, chars: text.length, hash: sha256(text), warnings };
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
