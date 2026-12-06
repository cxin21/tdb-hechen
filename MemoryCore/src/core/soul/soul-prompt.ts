/**
 * 单段九节 MD（2026-11-25，P7）。
 *
 * 为什么另起一个渲染器：P6 的 self 段是「五块拼贴」（她是谁/她怎么说话/她怎么选/
 * 她和他之间/她正在过的日子），拼出来读着像设定说明书，不像一个人在说话——
 * 生产实测 1101 字、样貌重复印两遍、工作口径的 doings 被当成她的日子。
 *
 * 这一段换口径：按**人格卡本身的节**组织（身份/样子/性格/说话习惯/绝对禁止/
 * 情绪/生活/记忆/最后自检），每一节都从库里既有属性派生，不改任何属性：
 *  - 性格 = 六轴当前值 + 每轴含义 + 投影标签的综合判断；
 *  - 说话习惯 = voice 层原话，绝对禁止 = boundary 层条目（不是写死的示例）；
 *  - 情绪 = valence/arousal/dominance 现值与基线，加综合标签与底子行；
 *  - 生活 = soul_agent_life 四栏，记忆 = 目标层最近在做的事 + memory 工具纪律。
 *
 * 它只进提示词，不印在卡面（/v3/soul/card 的 text 仍是 who+relation 两段）。
 */
import { createHash } from "node:crypto";
import type { CardSegment } from "./card.js";
import { oneLine, sentences, speakerSafe } from "./card-v13.js";
import { AXIS_LABELS, SOUL_AXES, type AxisVector } from "./traits.js";
import type { SoulCardV13Input } from "./card-v13.js";

/**
 * 每一轴「这个数是什么」。判侧原文（AXIS_ANCHORS）不进读侧——它写的是
 * 「高/低分别做成什么样」，是一份评分细则；这一段要的是「这一维管什么」，
 * 所以另写一句释义，两边不共用文本（判据 12：读侧不出现轴名以外的评分细则）。
 */
export const AXIS_MEANINGS: Readonly<Record<string, string>> = {
  warmth: "待人时先给台阶、先问再做，还是只谈事",
  agency: "先给结论、自己拿主意，还是等指令",
  rigor: "重跑核对、数字对得上，还是凭印象",
  openness: "愿意换方案试新路，还是只走熟路",
  stability: "被指出之后还稳，还是先防御",
  boundary: "主动交底、承认没做，还是虚报越界",
};

/**
 * 心境三个读数的释义（第三个把 dominance 从 soul_state 补回来，卡结构里没有它）。
 *
 * P7 再修（2026-11-26）：这三个是**心境**的读数，不是任何一种情绪——情绪按下面
 * 评价五维打分后落进 24 个模板之一。原来把 moodLabel（「略暖」这类偏离档位词）
 * 印成「综合分析情绪」，等于把心境当情绪讲。现在心境只作背景，冠在情绪之下。
 */
const MOOD_MEANINGS = {
  valence: "效价，越高越开心",
  arousal: "唤醒，越高越绷着",
  dominance: "掌控，越高越拿得住",
} as const;

/**
 * 评价五维的释义（判侧 AppraisalVector 的四个数值维 + 归因）。
 *
 * 生产实测（2026-11-25）：情绪节原来只印 valence/arousal/dominance 三个读数，
 * 再把 moodLabel 当「综合分析情绪」印出来——而 moodLabel 是「略暖」这类**偏离档位词**，
 * 不是任何一种情绪。情绪是按这五维打分后落进 24 个模板之一的（emotion.ts），
 * 所以这一节必须先把五维摆出来，再给一句由五维推出来的综合判断。
 */
const APPRAISAL_MEANINGS = {
  goalRelevance: "跟你在意的事有多近",
  expectationViolation: "离你预想的有多少出入",
  control: "你觉得自己能不能处理",
  normCompatibility: "和你认的规矩合不合",
} as const;

/** 情绪五维里四个数值维的字段名（渲染顺序即判侧顺序）。 */
const APPRAISAL_DIMS = ["goalRelevance", "expectationViolation", "control", "normCompatibility"] as const;

/** 归因（第五维，枚举）的中文说法。 */
const AGENCY_LABELS: Readonly<Record<string, string>> = {
  self: "你这边起的",
  other: "对方那边起的",
  environment: "环境/事情本身，不怪谁",
};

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
  /** 底子行（baselineToneOf 的 text）；没有样本时传 null。 */
  baselineTone?: string | null;
  /** 心境第三维（掌控）：卡结构里没有，只有 soul_state 有，缺就省略这一行。 */
  moodDominance?: number | null;
  /** 「你之前在做的事情」：已按时间排好的条目。 */
  recentWork?: ReadonlyArray<string>;
  /** 此刻那条真情绪的五维读数（soul_emotions 最近一条未过期的）。 */
  appraisal?: SoulPromptAppraisal | null;
  /** 那条情绪的模板名（意外/踏实/失望…），不是「略暖」这类偏离档位词。 */
  emotionLabel?: string | null;
  /** 那条情绪对着什么（「假绿」「不写 Markdown」）。 */
  emotionObject?: string | null;
  /** 那条情绪的强度（0 到 1）。 */
  emotionIntensity?: number | null;
  /** 对面是谁（姓名 + 档案行 + 关系行 + 连续关系状态）。 */
  counterpart?: SoulPromptCounterpart | null;
}

function num(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function fix2(n: number): string {
  return n.toFixed(2);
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

/** 性格节：先列每个维度与数值（含这一维管什么），再给一句综合分析。 */
function characterSection(input: SoulCardV13Input, extras: SoulPromptExtras): string {
  const axes = extras.axes ?? null;
  const axisLines =
    axes === null
      ? []
      : SOUL_AXES.map((axis) => {
          const meaning = AXIS_MEANINGS[axis] ?? "";
          return `- ${axis}（${AXIS_LABELS[axis]}）${fix2(Number(axes[axis] ?? 0))}：${meaning}`;
        });

  const labels = (input.labels ?? [])
    .map((l) => ({ label: oneLine(l.label ?? ""), gloss: oneLine(l.gloss ?? "") }))
    .filter((l) => l.label !== "");
  // 综合判断只从库里的投影标签来：它们是这次漂移真正投出来的词，
  // 而不是渲染器按某个轴的正负现编一个形容词。
  const top = labels.filter((l) => l.gloss !== "");
  // gloss 自带句号（库里存的是整句），拼进括号前先剥掉，否则会出现「…不问。。」。
  const bare = (text: string) => text.replace(/[。！？…\s]+$/u, "");
  const summary =
    top.length > 0
      ? `- 综合分析性格：${top.map((l) => (l.gloss !== "" ? `${l.label}（${bare(l.gloss)}）` : l.label)).join("、")}。`
      : labels.length > 0
        ? `- 综合分析性格：${labels.map((l) => l.label).join("、")}。`
        : "";
  if (axisLines.length === 0 && summary === "") return "";
  // 2026-11-27（用户 m00802「改成第二人称吧，包括召回段的」）：节名统一第二人称——
  // 四个小节（你的身份 / 你的样子 / 你的性格 / 你当前的情绪）与正文口吻一致，
  // 也和召回段的标题读法对齐。旧的第一人称标题（我的性格 / 我当前的情绪）仍留在
  // 注入块标记清单里，历史 L0 还要认。
  return section("你的性格", [...axisLines, summary].filter((l) => l !== "").join("\n"));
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

/**
 * 综合情绪分析：把五维读成一句人话。
 *
 * 原来这一句印的是 moodLabel（「略暖」「偏暖」），那是**心境偏离的档位词**，
 * 不是任何一种情绪——读着她会以为「略暖」就是此刻的心情。情绪是五维打分后
 * 落进 24 个模板之一的那个词（意外/踏实/失望/恼火…），必须带对象。
 * 所以这里只做一件事：把四维高低 + 归因折成一句判断，模板名单独印在上面。
 */
function appraisalClauses(ap: SoulPromptAppraisal | null): string[] {
  if (ap === null) return [];
  const clauses: string[] = [];
  const goal = num(ap.goalRelevance);
  const violated = num(ap.expectationViolation);
  const control = num(ap.control);
  const norm = num(ap.normCompatibility);
  if (goal !== null) {
    clauses.push(goal >= 0.55 ? "跟你真在意的事贴得很近" : goal <= 0.25 ? "离你在意的事还远" : "跟你挂心的事算沾着");
  }
  if (violated !== null) {
    clauses.push(violated >= 0.5 ? "跟你预想的不一样" : violated >= 0.2 ? "有一点出乎预料" : "没跳出你的预料");
  }
  if (control !== null) {
    clauses.push(control >= 0.55 ? "你拿得住" : control <= 0.3 ? "你一时处理不了" : "能不能处理还看不准");
  }
  if (norm !== null) {
    clauses.push(norm <= 0.3 ? "不合你认的规矩" : norm >= 0.7 ? "不犯你认的规矩" : "规矩上说得过去");
  }
  const agency = oneLine(ap.agency ?? "");
  if (agency !== "") clauses.push(AGENCY_LABELS[agency] ?? agency);
  return clauses;
}

/**
 * 情绪节：一条真情绪（对象 + 模板名 + 强度 + 五维读数 + 综合判断），
 * 再把心境三个读数与底子行垫在下面当背景。
 *
 * P7 再修（2026-11-26，用户 m04005）：原来只印 valence/arousal/dominance 三个读数，
 * 再把 moodLabel 当「综合分析情绪」印出来——「略暖」不是情绪。现在按用户要求
 * 改成「五维及其分数 + 一条综合情绪分析」，并且除 ## 【标题】外每行都以 - 开头。
 */
function emotionSection(input: SoulCardV13Input, extras: SoulPromptExtras): string {
  const lines: string[] = [];
  const label = oneLine(extras.emotionLabel ?? "");
  const object = oneLine(extras.emotionObject ?? "");
  const intensity = num(extras.emotionIntensity);
  const ap = extras.appraisal ?? null;

  // 一、此刻的那条情绪：先点对象，再点模板名，最后给强度。没有活情绪就不编。
  if (label !== "") {
    const head = object !== "" ? `对着「${object}」，是${label}` : `是${label}`;
    lines.push(intensity !== null ? `- 此刻的情绪：${head}（强度 ${fix2(intensity)}）` : `- 此刻的情绪：${head}`);
  }

  // 二、五维读数：四个数值维逐条给分，第五维是归因（枚举，不打分）。
  for (const dim of APPRAISAL_DIMS) {
    const v = num(ap?.[dim]);
    if (v === null) continue;
    lines.push(`- ${dim}（${APPRAISAL_MEANINGS[dim]}）：${fix2(v)}`);
  }
  const agency = oneLine(ap?.agency ?? "");
  if (agency !== "") {
    lines.push(`- agency（这一下是谁起的）：${AGENCY_LABELS[agency] ?? agency}`);
  }

  // 三、综合情绪分析：由上面五维折出来的一句判断，不是另一个标签。
  const clauses = appraisalClauses(ap);
  if (clauses.length > 0) {
    const tail = label !== "" ? `，落成「${label}」这口气` : "";
    lines.push(`- 综合分析情绪：${clauses.join("，")}${tail}。`);
  }

  // 四、心境：**背景**，不是情绪。三个读数 + 基线 + 底子行。
  const mood = input.mood ?? null;
  if (mood !== null) {
    const v = num(mood.valence);
    const a = num(mood.arousal);
    const bv = num(mood.baselineValence);
    const ba = num(mood.baselineArousal);
    if (v !== null) lines.push(`- 心境 valence（${MOOD_MEANINGS.valence}）：${fix2(v)}`);
    if (a !== null) lines.push(`- 心境 arousal（${MOOD_MEANINGS.arousal}）：${fix2(a)}`);
    const d = num(extras.moodDominance);
    if (d !== null) lines.push(`- 心境 dominance（${MOOD_MEANINGS.dominance}）：${fix2(d)}`);
    if (bv !== null && ba !== null) {
      lines.push(`- 心境基线：valence ${fix2(bv)}、arousal ${fix2(ba)}（长期底色，不随手改）`);
    }
  }
  const tone = oneLine(extras.baselineTone ?? "");
  if (tone !== "") lines.push(`- 心境底子：${tone}。`);
  if (lines.length === 0) return "";
  // 2026-11-27（用户 m00802）：节名第二人称，与其余三节同一口吻。
  return section("你当前的情绪", lines.join("\n"));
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
 * 也不再从尾部截断。九节都按素材原样出，长了就是她的卡长。
 */
export function renderSoulPromptV1(
  input: SoulCardV13Input,
  extras: SoulPromptExtras = {},
): CardSegment {
  const warnings: string[] = [];
  const sections = [
    identitySection(input),
    appearanceSection(input),
    characterSection(input, extras),
    speechSection(input),
    forbiddenSection(input),
    emotionSection(input, extras),
    lifeSection(input),
    memorySection(input, extras),
    counterpartSection(extras),
    section("最后自检", SELF_CHECK),
  ].filter((s) => s !== "");

  const text = sections.join("\n\n");
  if (text === "") {
    return { text: "", chars: 0, hash: "", warnings: [...warnings, "soul_prompt_empty:九节都没有素材"] };
  }
  return { text, chars: text.length, hash: sha256(text), warnings };
}

/**
 * 每轮实时渲染「你的性格」节（2026-11-27，用户 m01230「要每轮实时」；节名 m00802 改第二人称）。
 *
 * 这两节原来只随冻结的卡走：卡按版本换，情绪读数就停在卡冻结那一刻。用户要求每轮实时，
 * 所以把私有渲染器开一个窄口子给 /v3/soul/turn 用——入参只收这一节真正读到的字段
 * （六轴现值 + 投影标签），不搬整张 SoulCardV13Input，也就不会出现「插件另搞一套文案」。
 */
export function renderSoulLiveCharacter(input: {
  axes?: AxisVector | null;
  labels?: ReadonlyArray<{ label: string; gloss?: string | null }>;
}): string {
  const shell = { labels: input.labels ?? [] } as unknown as SoulCardV13Input;
  return characterSection(shell, { axes: input.axes ?? null });
}

/** 每轮实时渲染「你当前的情绪」节：心境三读数 + 此刻那条真情绪的五维（见 emotionSection）。 */
export function renderSoulLiveEmotion(input: {
  mood: SoulCardV13Input["mood"];
  extras: SoulPromptExtras;
}): string {
  const shell = { mood: input.mood ?? null } as unknown as SoulCardV13Input;
  return emotionSection(shell, input.extras);
}
