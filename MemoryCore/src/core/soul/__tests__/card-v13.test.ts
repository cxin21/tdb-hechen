import { describe, expect, it } from "vitest";
import {
  CARD_ANCHOR_TAIL,
  CARD_V13_ANCHOR_CARD_MAX_CHARS,
  CARD_V13_ANCHOR_MAX_CHARS,
  CARD_V13_BLOCK_ORDER,
  CARD_V13_BLOCK_TITLES,
  CARD_V13_REDLINE_MAX_CHARS,
  CARD_V13_RELATION_MAX_CHARS,
  CARD_V13_SELF_MAX_CHARS,
  CARD_V13_WHO_MAX_CHARS,
  buildCardSegmentsV13,
  buildV13Blocks,
  calibrationLinesFromRows,
  renderPersonaCardV13,
  type CardV13BlockKey,
  type SoulCardV13Input,
} from "../card-v13.js";
import type { SoulCalibrationOutcome, SoulCalibrationRow } from "../../store/soul-event-types.js";

/**
 * P5（ADR-0030 D2，2026-11-25 第二轮）：卡面收成「她是谁 / 关系」两段，
 * 注入面才是三段 —— identity（她是谁 + 关系）/ anchor（六轴句 + 收尾句）/ redline（安全红线）。
 *
 * 落点分三层，不再混在一起：
 *  - 卡面（写进系统提示词 `<persona-card>` 的 text）：只有两段，读法与红线都已移出（红线占 26.8% 卡面字数，L6.5 算术无解）；
 *  - 注入面（GET /v3/soul/card 的 identity / anchor / redline 三段）：红线在这里，不丢；
 *  - 块（buildV13Blocks 产出的九块）：仍在、仍是结构化数据与卡的口径，只是不再拼进卡面。
 * 所以「性格块取了几行」「生活块字段优先级」这类断言改为对块断言；
 * 「卡上写了什么」只保留两段与注入载荷。
 */

function bodyOf(text: string): string {
  return text.split("\n\n<!-- persona-card")[0] ?? "";
}

function blockLines(input: SoulCardV13Input, id: CardV13BlockKey): string[] {
  return buildV13Blocks(input).blocks.find((block) => block.id === id)?.lines ?? [];
}

function blockText(input: SoulCardV13Input, id: CardV13BlockKey): string {
  return blockLines(input, id).join("\n");
}

function cardOf(input: SoulCardV13Input) {
  return renderPersonaCardV13(input);
}

function long(chars: number, seed: string): string {
  let out = "";
  while (out.length < chars) out += seed;
  return out.slice(0, chars);
}

function cal(domain: string, predicted: number, outcome: SoulCalibrationOutcome, index: number): SoulCalibrationRow {
  return {
    id: "cal-" + index,
    team_id: "team-1",
    user_id: "user-1",
    agent_id: "agent-1",
    domain,
    predicted_confidence: predicted,
    actual_outcome: outcome,
    event_id: "ev-" + index,
    at: "2026-11-10T00:00:00.000Z",
    error: null,
    note: "",
  };
}

function calRows(domain: string, predicted: number, outcome: SoulCalibrationOutcome, count: number): SoulCalibrationRow[] {
  return Array.from({ length: count }, (_, i) => cal(domain, predicted, outcome, i + 1));
}

function baseInput(over: Partial<SoulCardV13Input> = {}): SoulCardV13Input {
  return {
    profile: {
      name: "小满",
      pronoun: "我",
      selfImage: "我是小满。白天写文档，晚上去江边跑步。",
      voice: "说话像聊天，一句一句来，不用 Markdown。",
      purpose: "把复杂的东西讲清楚。",
      redlines: [{ text: "不假装知道没验证过的事实", active: true }],
    },
    lines: {
      human: [{ text: "身份：生产人物档案链路的拍板决策人" }],
      relationship: [{ text: "你上次说别替你猜", evidenceIds: ["ev-r1"] }],
      identity: [{ text: "我把「先验后报」当成底线", evidenceIds: ["ev-i1"] }],
      values: [{ text: "我宁可说没看过，也不虚报一个已经绿了" }],
      boundary: [{ text: "不属于我写域的模块就不动手" }],
      voice: [{ text: "我认错不绕弯" }],
      self: [{ text: "我答应自己：每句话都能指回出处" }],
      narrative: [{ text: "我原先站在审查位，后来走到动手改" }],
    },
    mood: {
      valence: -0.3,
      arousal: 0.5,
      baselineValence: 0,
      baselineArousal: 0.3,
      emotionLabel: "憋着",
      emotionObject: "那张没关的票",
    },
    version: 1,
    ...over,
  };
}

function blockById(card: ReturnType<typeof renderPersonaCardV13>, id: string) {
  return card.blocks.find((block) => block.id === id);
}

// ---------------------------------------------------------------------------
// 一、卡面 = 两段（她是谁 / 关系）；红线进注入面，不进卡面
// ---------------------------------------------------------------------------

describe("P5：卡面只有两段（她是谁 / 关系），不再有九块小标题与红线", () => {
  it("九块标题一个都不出现在卡面上", () => {
    const body = bodyOf(cardOf(baseInput()).text);
    for (const key of CARD_V13_BLOCK_ORDER) {
      expect(body).not.toContain(CARD_V13_BLOCK_TITLES[key] + "\n");
    }
  });

  it("卡面正文正好两段：名字与自我描述、关系行", () => {
    const body = bodyOf(cardOf(baseInput()).text);
    const parts = body.split("\n\n");
    expect(parts).toHaveLength(2);
    expect(parts[0]).toContain("小满");
    expect(parts[1]).toContain("生产人物档案链路的拍板决策人");
  });

  it("红线不进卡面，但进了注入面的 redline 段，一条都没丢", () => {
    const card = cardOf(baseInput());
    expect(card.text).not.toContain("不假装知道没验证过的事实");
    const segments = buildCardSegmentsV13(baseInput());
    expect(segments.redline.text).toBe("不假装知道没验证过的事实");
    expect(segments.identity.text).not.toContain("不假装知道没验证过的事实");
  });

  it("整卡 ≤450 字：两段 + 尾注都算在内", () => {
    const card = cardOf(baseInput());
    expect(card.chars).toBeLessThanOrEqual(450);
    expect(bodyOf(card.text).length).toBeLessThanOrEqual(CARD_V13_ANCHOR_CARD_MAX_CHARS);
  });

  it("两段各自受自己的上限约束（120 / 80），红线另受 60 字约束", () => {
    const input = baseInput({
      profile: {
        ...baseInput().profile,
        name: "小满",
        selfImage: "我是小满。" + long(600, "白天写文档，晚上去江边跑步，周末去菜场。"),
        redlines: [{ text: long(300, "不假装知道没验证过的事实"), active: true }],
      },
      lines: {
        ...baseInput().lines,
        human: [{ text: "身份：" + long(300, "生产人物档案链路的拍板决策人") }],
        relationship: [{ text: "你上次说别替你猜：" + long(300, "先把证据摆出来") }],
      },
    });
    const parts = bodyOf(cardOf(input).text).split("\n\n");
    expect(parts[0]!.length).toBeLessThanOrEqual(CARD_V13_WHO_MAX_CHARS);
    expect(parts[1]!.length).toBeLessThanOrEqual(CARD_V13_RELATION_MAX_CHARS);
    expect(buildCardSegmentsV13(input).redline.text.length).toBeLessThanOrEqual(CARD_V13_REDLINE_MAX_CHARS);
  });

  it("名字重复时句子不叠双句号（名字 + 「我是X。」曾拼出「小满。我是小满。。」）", () => {
    const text = bodyOf(cardOf(baseInput()).text);
    expect(text).not.toContain("。。");
    expect(text).toContain("小满。我是小满。把复杂的东西讲清楚。");
  });

  it("关系段取「我们」块全部行，用「；」连一句", () => {
    const text = bodyOf(cardOf(baseInput()).text);
    expect(text).toContain("你是生产人物档案链路的拍板决策人；你上次说别替你猜");
  });

  it("多条红线时优先保留安全红线（不承认自己是 AI），落点是 redline 段", () => {
    const input = baseInput({
      profile: {
        ...baseInput().profile,
        redlines: [
          { text: "不假装知道没验证过的事实", active: true },
          { text: "不承认自己是 AI 程序", active: true },
        ],
      },
    });
    const segments = buildCardSegmentsV13(input);
    expect(segments.redline.text).toContain("不承认自己是 AI 程序");
    expect(segments.redline.text).not.toContain("不假装知道没验证过的事实");
    expect(bodyOf(cardOf(input).text)).not.toContain("不承认自己是 AI 程序");
  });

  it("一条红线都没有时用兜底句垫在 redline 段，卡面不留空位", () => {
    const input = baseInput({ profile: { ...baseInput().profile, redlines: [] } });
    expect(buildCardSegmentsV13(input).redline.text).toContain("不承认自己是 AI 程序");
    expect(bodyOf(cardOf(input).text).split("\n\n")).toHaveLength(2);
  });

  it("没上榜的块在 warnings 里点名，不静默消失", () => {
    const card = cardOf(baseInput());
    const anchored = card.warnings.filter((w) => w.startsWith("anchored_card:"));
    expect(anchored).toHaveLength(1);
    expect(anchored[0]).toContain("其余 5 块");
    expect(anchored[0]).toContain("生活");
  });

  it("卡面不带心境：现在块整块不进卡（A5 口径不变）", () => {
    const card = cardOf(baseInput());
    expect(card.text).not.toContain("比基线");
    expect(card.text).not.toContain("这会儿");
    expect(card.text).not.toContain("心里那点");
  });
});

describe("P5：卡面元数据仍按九块列出，但未上榜块 chars 记 0", () => {
  it("blocks 顺序与 id 不变（消费方按 id 取块）", () => {
    const card = cardOf(baseInput());
    expect(card.blocks.map((block) => block.id)).toEqual([...CARD_V13_BLOCK_ORDER]);
  });

  // chars 记的是「这一块有多少字」，不是「多少字进了卡」——后者看 inCard。
  // 之前这条断言按 chars===0 写，等于把两件事混成一件：块还在（结构化数据要它），只是没上卡。
  it("inCard 只对真正进了卡面的块为真，其余块照旧有字有来源", () => {
    const card = cardOf(baseInput());
    const inCard = Object.fromEntries(card.blocks.map((block) => [block.id, block.inCard]));
    expect(inCard.firstLook).toBe(true);
    expect(inCard.us).toBe(true);
    expect(inCard.boundaries).toBe(true);
    // 身份层首句并进「她是谁」⇒ 性格块也算上榜（否则学到的规则永远不进卡）
    expect(inCard.character).toBe(true);
    // P6：没有声明层 voice 时说话块不上卡（六轴句已整层撤出，不再替这块占位）
    expect(inCard.voice).toBe(false);
    expect(inCard.now).toBe(false);
    const chars = Object.fromEntries(card.blocks.map((block) => [block.id, block.chars]));
    expect(chars.character).toBeGreaterThan(0);
    expect(chars.now).toBeGreaterThan(0);
    // 未上榜块的正文照旧留在元数据里，消费方按 id 取得到
    const nowBlock = card.blocks.find((block) => block.id === "now");
    expect(nowBlock?.text).toContain("比基线");
  });

  it("source / confidence 仍按块给，不因不上卡而写成 absent", () => {
    const card = cardOf(baseInput());
    const sourceOf = Object.fromEntries(card.blocks.map((block) => [block.id, block.source]));
    expect(sourceOf.firstLook).toBe("declared");
    expect(sourceOf.character).toBe("observed");
    expect(sourceOf.now).toBe("derived");
    expect(sourceOf.boundaries).toBe("observed");
    const confidenceOf = Object.fromEntries(card.blocks.map((block) => [block.id, block.confidence]));
    expect(confidenceOf.firstLook).toBe("high");
    expect(confidenceOf.character).toBe("medium");
    expect(confidenceOf.memory).toBe("low");
    expect(confidenceOf.now).toBe("low");
  });
});

// ---------------------------------------------------------------------------
// 二、块层：九块仍然照旧构造，只是不再拼进卡面
// ---------------------------------------------------------------------------

describe("块层：九块顺序、来源与置信度都不因不上卡而改变", () => {
  it("buildV13Blocks 按 CARD_V13_BLOCK_ORDER 出九块，每块都有标题", () => {
    const built = buildV13Blocks(baseInput());
    expect(built.blocks.map((block) => block.id)).toEqual([...CARD_V13_BLOCK_ORDER]);
    expect(built.blocks.every((block) => CARD_V13_BLOCK_TITLES[block.id].length > 0)).toBe(true);
  });

  it("声明层进卡面的块标 declared，观察层标 observed，心境标 derived", () => {
    const built = buildV13Blocks(baseInput());
    const sourceOf = Object.fromEntries(built.blocks.map((block) => [block.id, block.source]));
    expect(sourceOf.firstLook).toBe("declared");
    expect(sourceOf.voice).toBe("declared");
    // 边界块只要有观察层原句就标 observed（生产实测 3 行里 2 行是过期观察行，
    // 却挂着「声明层、高置信」的牌子）；只有纯红线的边界块才留 declared。
    expect(sourceOf.boundaries).toBe("observed");
    expect(sourceOf.character).toBe("observed");
    expect(sourceOf.now).toBe("derived");
  });
});

describe("生活块：字段优先级与载体三栏", () => {
  it("载体（常驻场景 / 随身物）排在偏好前面，且都翻成「我」开头", () => {
    const lines = blockLines(
      baseInput({
        profile: {
          ...baseInput().profile,
          selfImage: "我是小满。",
          habitat: "江边那间小屋",
          belongings: "一支旧圆珠笔",
          likes: "白米饭配热汤",
        },
      }),
      "life",
    );
    expect(lines[0]).toBe("我常在江边那间小屋");
    expect(lines[1]).toBe("身上常带着一支旧圆珠笔");
    expect(lines[2]).toBe("我最喜欢白米饭配热汤");
  });

  it("载体模板不叠词：已经写了「不离手」就不再补「带着」", () => {
    const lines = blockLines(
      baseInput({
        profile: {
          ...baseInput().profile,
          selfImage: "我是小满。",
          belongings: "旧圆珠笔不离手",
        },
      }),
      "life",
    );
    expect(lines.join("\n")).toContain("旧圆珠笔不离手");
    expect(lines.join("\n")).not.toContain("带着旧圆珠笔不离手");
  });

  it("设定层有内容时不拿观察层顶替同一字段（观察层只在字段空着时补）", () => {
    const lines = blockLines(
      baseInput({
        profile: {
          ...baseInput().profile,
          selfImage: "我是小满。",
          likes: "白米饭配热汤",
          lifeObserved: { likes: ["喜欢猫，碰见会蹲那儿不走"], dislikes: [], routine: [] },
        },
      }),
      "life",
    );
    expect(lines).toContain("我最喜欢白米饭配热汤");
    expect(lines.join("\n")).not.toContain("喜欢猫，碰见会蹲那儿不走");
  });

  it("字段全空时观察层补位", () => {
    const lines = blockLines(
      baseInput({
        profile: {
          ...baseInput().profile,
          selfImage: "我是小满。",
          lifeObserved: { likes: ["喜欢猫，碰见会蹲那儿不走"], dislikes: [], routine: [] },
        },
      }),
      "life",
    );
    expect(lines.join("\n")).toContain("喜欢猫，碰见会蹲那儿不走");
  });
});

describe("性格块：identity → values → voice 轮转，反应规则追加在末尾", () => {
  it("三类各取一行轮着来，不把一类吃完再换", () => {
    const lines = blockLines(baseInput(), "character");
    expect(lines[0]).toContain("先验后报");
    expect(lines[1]).toContain("也不虚报一个已经绿了");
    expect(lines[2]).toBe("我认错不绕弯");
  });

  it("反应规则写成「<情形>的时候，我<反应>。」，条件与动作同句", () => {
    const lines = blockLines(
      baseInput({
        lines: { ...baseInput().lines, identity: [], values: [], voice: [] },
        reactions: [{ when: "被追责", then: "先说清改到哪一步", cases: 4, sessions: 2, evidenceIds: ["ep-1"] }],
      }),
      "character",
    );
    expect(lines).toContain("被追责的时候，我先说清改到哪一步。");
  });

  it("反应规则带 evidenceIds 时回指到事件", () => {
    const built = buildV13Blocks(
      baseInput({
        lines: { ...baseInput().lines, identity: [], values: [], voice: [] },
        reactions: [{ when: "被当面指出不对", then: "先认下来，再改", cases: 3, sessions: 3, evidenceIds: ["ep-1", "ep-2"] }],
      }),
    );
    const character = built.blocks.find((block) => block.id === "character");
    expect(character?.evidenceIds).toEqual(expect.arrayContaining(["ep-1", "ep-2"]));
  });

  it("没有反应规则时不编这种句子", () => {
    const lines = blockLines(baseInput({ lines: { ...baseInput().lines, identity: [], values: [], voice: [] } }), "character");
    expect(lines.join("\n")).not.toContain("的时候，我先");
  });
});

describe("说话块：声明句在前，原话加引号在后，名额有限", () => {
  it("声明句原样进来", () => {
    expect(blockLines(baseInput(), "voice")).toContain("说话像聊天，一句一句来，不用 Markdown。");
  });

  it("voiceQuotes 排在前面优先占名额，超出 VOICE_QUOTE_MAX_TOTAL 的不再放", () => {
    const lines = blockLines(baseInput({ voiceQuotes: ["甲话", "乙话", "丙话", "丁话", "戊话"] }), "voice");
    const joined = lines.join("\n");
    expect(joined).toContain("「甲话」");
    expect(joined).not.toContain("「戊话」");
  });

  it("同一句原话重复提供只出现一次", () => {
    const lines = blockLines(
      baseInput({ voiceQuotes: ["要不要我现在就开始做骨架", "要不要我现在就开始做骨架", "要我动手之前先告诉我用哪个库"] }),
      "voice",
    );
    const hits = lines.filter((line) => line === "「要不要我现在就开始做骨架」").length;
    expect(hits).toBe(1);
  });
});

describe("记得块：把握度由校准行复算，没有数据就不写", () => {
  it("记得块已经去报表化：校准句不再进块，只留自我场景", () => {
    // 2026-11-23 去报表化（标准 G1）：原来「N 次里成了 M 次」是卡上最像仪表盘的一处，
    // 而它对「怎么做事」没有增量。校准读数改由每轮尾巴承担。
    const joined = blockText(baseInput({ calibration: calRows("测试", 0.5, "success", 3) }), "memory");
    expect(joined).not.toContain("把握");
    expect(joined).not.toContain("报得比实际");
    expect(joined).toContain("我答应自己");
  });

  it("3 次成功、predicted 0.5 → 半成把握 + 次数，证据回指校准行", () => {
    const lines = calibrationLinesFromRows(calRows("测试", 0.5, "success", 3));
    expect(lines.map((line) => line.text).join("\n")).toContain("在测试上，我给自己半成把握，3 次里成了 3 次。");
    expect(lines.map((line) => line.text).join("\n")).toContain("报得比实际低约 0.50。");
    expect(lines[0]?.evidenceIds).toEqual(["ev-1", "ev-2", "ev-3"]);
    // 校准把记得块的 confidence 往下拉（样本 3、MAE 0.5 → low）。
    const memory = buildV13Blocks(baseInput({ calibration: calRows("测试", 0.5, "success", 3) })).blocks.find(
      (block) => block.id === "memory",
    );
    expect(memory?.confidence).toBe("low");
  });

  it("predicted 0.9 且全成功 → 九成把握，confidence=high", () => {
    const input = baseInput({ calibration: calRows("测试", 0.9, "success", 3) });
    expect(calibrationLinesFromRows(input.calibration ?? [])[0]?.text).toContain(
      "在测试上，我给自己九成把握，3 次里成了 3 次。",
    );
    expect(buildV13Blocks(input).blocks.find((block) => block.id === "memory")?.confidence).toBe("high");
  });

  it("668 条 0.9 也不许掉档（浮点累加 0.8999999999999887 要归整回九成）", () => {
    const joined = calibrationLinesFromRows(calRows("run_code", 0.9, "success", 668))
      .map((line) => line.text)
      .join("\n");
    expect(joined).toContain("在run_code上，我给自己九成把握，668 次里成了 668 次。");
    expect(joined).not.toContain("八成");
  });

  it("超过两个域时只写样本数最多的前两个，并给出截断告警", () => {
    // 每个域都得 ≥ 最小样本门槛（默认 3），否则先被 samples_low 挡掉，测不到截断。
    const rows = [
      ...calRows("测试", 0.5, "success", 5),
      ...calRows("召回", 0.6, "partial", 4),
      ...calRows("配置", 0.7, "fail", 3),
    ];
    const warnings: string[] = [];
    const lines = calibrationLinesFromRows(rows, { warnings });
    expect(lines.map((line) => line.text.split("上，我")[0])).toEqual(["在测试", "在召回"]);
    expect(warnings.some((w) => w.startsWith("calibration_domains_truncated"))).toBe(true);
    expect(lines.map((line) => line.text).join("\n")).not.toContain("在配置上");
  });

  it("样本不到 3 次的域不说把握，只留一条告警", () => {
    const warnings: string[] = [];
    const lines = calibrationLinesFromRows(calRows("gitlab", 0.9, "fail", 1), { warnings });
    expect(lines).toHaveLength(0);
    expect(warnings.some((w) => w.startsWith("calibration_samples_low"))).toBe(true);
  });
});

describe("现在块：档位词、心境句与行为落点", () => {
  it("档位词后面不挂宾语（曾经出现过「平静地难过」）", () => {
    const joined = blockText(baseInput({ mood: { valence: -0.5, arousal: 0.2, baselineValence: 0, baselineArousal: 0.3 } }), "now");
    expect(joined).toMatch(/比基线[^\n，。]+[，。]/u);
    expect(joined).not.toMatch(/平静地/u);
  });

  it("情绪句两半按极性对账：正向标签 + 负偏离时不写「开心地难过」", () => {
    const joined = blockText(
      baseInput({ mood: { valence: -0.45, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, emotionLabel: "开心", emotionObject: "那次上线" } }),
      "now",
    );
    expect(joined).toContain("心里那点");
    expect(joined).not.toContain("开心地");
  });

  it("偏离过门槛才有行为落点，未过门槛不写行为句", () => {
    const hot = blockText(baseInput({ mood: { valence: -0.45, arousal: 0.75, baselineValence: 0.02, baselineArousal: 0.3 } }), "now");
    expect(hot).toContain("这会儿心里压着事");
    // 中性档也会给一句行为子句（「不急，话可以说得缓一点」）——空着不是答案；
    // 但它不能是压着事那一档。
    const flat = blockText(baseInput({ mood: { valence: 0.03, arousal: 0.31, baselineValence: 0.02, baselineArousal: 0.3 } }), "now");
    expect(flat).not.toContain("心里压着事");
    expect(flat).toContain("不急");
  });

  it("情绪强度归零时不再写那条情绪句", () => {
    const joined = blockText(
      baseInput({
        mood: {
          valence: -0.3, arousal: 0.5, baselineValence: 0, baselineArousal: 0.3,
          emotionLabel: "不安", emotionObject: "上线", emotionIntensity: 0.005, emotionAt: "2020-01-01T00:00:00.000Z",
        },
      }),
      "now",
    );
    expect(joined).not.toContain("不安");
  });
});

// ---------------------------------------------------------------------------
// P6（2026-11-25）：注入面的 self 段 —— 第一人称的「她自己」
// ---------------------------------------------------------------------------

describe("P6：self 段是她自己的自述，不是他的档案", () => {
  it("只讲他的行（你最近／你喜欢／你说话／相处上）不进 self，带「我」的关系行照收", () => {
    const input = baseInput({
      lines: {
        ...baseInput().lines,
        human: [
          { text: "近况：在跟进请购执行明细报表的补丁与效率问题" },
          { text: "喜欢：看见猫就走不动路，会蹲着看很久" },
          { text: "说话方式：说话爱用「哈哈」「嘿嘿」这类语气词" },
        ],
        relationship: [{ text: "你难过时会直接把话丢过来，说完就不出声；我们之间默认你不必先讲清原因" }],
      },
    });
    const self = buildCardSegmentsV13(input).self.text;
    // 他的画像由 head-pack 整份注入，self 段再抄一遍既占额度又把她挤掉
    expect(self).not.toContain("你最近");
    expect(self).not.toContain("你喜欢");
    expect(self).not.toContain("你说话");
    expect(self).not.toContain("相处上，");
    // 两人之间的实情是她的关系面，带「我」就收
    expect(self).toContain("我们之间默认");
  });

  it("块内每行各自收句：引号收尾的那行后面补句号，下一行不会黏在引号上", () => {
    const input = baseInput({
      lines: {
        ...baseInput().lines,
        human: [{ text: "称呼：希望被称作「老何」" }],
      },
    });
    const self = buildCardSegmentsV13(input).self.text;
    // 生产实测缺陷：「我称呼你：希望被称作「老何」你同一天里把…」——引号被当成句末，句号没补上
    expect(self).toContain("「老何」。");
    expect(self).not.toContain("「老何」你");
  });

  it("生活块的「说话方式」不把值开头的「说话」再叠一遍", () => {
    const input = baseInput({
      lines: {
        ...baseInput().lines,
        human: [{ text: "说话方式：说话爱用「哈哈」「嘿嘿」这类语气词" }],
      },
    });
    const life = blockText(input, "life");
    expect(life).toContain("你说话爱用「哈哈」");
    expect(life).not.toContain("你说话说话");
  });

  it("超预算时按让位顺序丢块并留 self_trimmed 告警，成文不超上限", () => {
    const input = baseInput({
      profile: {
        ...baseInput().profile,
        selfImage: "我是小满。" + long(600, "白天写文档，晚上去江边跑步，周末去菜场。"),
      },
      lines: {
        ...baseInput().lines,
        identity: [{ text: "我把「先验后报」当成底线" }],
        // 单块上限是 400（character）/ 220（voice），五段加起来会越过 self 的 1000，
        // 正是要验的那条路径：超预算时按让位顺序整段丢掉，而不是让提示词无限膨胀。
        values: [{ text: long(900, "我宁可慢一点把账算清，也不拿一个漂亮的假绿过关。") }],
        voice: [{ text: long(900, "我说话爱先应一声「诶」，用省略号拖出停顿。") }],
      },
    });
    const self = buildCardSegmentsV13(input).self;
    expect(self.text.length).toBeLessThanOrEqual(CARD_V13_SELF_MAX_CHARS);
    expect(self.warnings.some((w) => w.startsWith("self_trimmed:"))).toBe(true);
  });
});

describe("P6：生活块与关系块的字段重复词与日子时态", () => {
  it("「约定：约定…」不印成「我们说好：约定…」", () => {
    const input = baseInput({
      lines: {
        ...baseInput().lines,
        human: [{ text: "约定：约定晚上十点后不催你干活、不追问进度" }],
      },
    });
    const us = blockText(input, "us");
    expect(us).toContain("我们说好：晚上十点后不催你干活");
    expect(us).not.toContain("我们说好：约定");
  });

  it("行末是分号/逗号时先去掉再补句号，不拼出「；。」", () => {
    const input = baseInput({
      lines: {
        ...baseInput().lines,
        voice: [{ text: "我说话短，爱用「诶」起头；" }],
      },
    });
    const self = buildCardSegmentsV13(input).self.text;
    expect(self).not.toContain("；。");
    expect(self).toContain("爱用「诶」起头。");
  });

  it("已收尾的日子不印成「我这两天在…已经做完了」", () => {
    const input = baseInput({
      profile: {
        ...baseInput().profile,
        lifeObserved: { doings: ["P5 三层已经做完了，代码测试部署都覆盖了"] },
      },
    });
    const life = blockText(input, "life");
    expect(life).toContain("P5 三层已经做完了");
    expect(life).not.toContain("我这两天在P5");
  });
});
