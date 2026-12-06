import { describe, expect, it } from "vitest";
import {
  MOOD_TONE_THRESHOLD,
  TEMPERAMENT_THRESHOLD,
  avgSentenceLen,
  moodBehaviorClauses,
  moodBehaviorLine,
  moodHalfLifeScale,
  moodToneFromMood,
  temperamentFromState,
  temperamentViolations,
} from "../temperament.js";
import { SEED_LABELS, seedStateFromSeeds, type AxisVector } from "../traits.js";
import { normalizeMoodHalfLife } from "../emotion.js";
import { CARD_ANCHOR_TAIL, buildCardSegmentsV13, renderPersonaCardV13, type SoulCardV13Input } from "../card-v13.js";

/**
 * 六轴 → 行为参数 → 卡面文本（本轮 P0 的翻译层）。
 *
 * 这组用例只锁三件事，不碰库也不碰配置：
 *  1) 轴向量到行为参数的映射（门槛、方向、句长档）是确定的；
 *  2) 卡面「说话」块真的会因六轴不同而不同——这正是此前缺的一环（card-v13 以前不读 input.state）；
 *  3) 违约检测只在方向相抵时判违约，不把正常长句判成违约。
 */

const MID: AxisVector = { warmth: 0, agency: 0, rigor: 0, openness: 0, stability: 0, boundary: 0 };

function axisOf(delta: Partial<AxisVector>): AxisVector {
  return { ...MID, ...delta };
}

describe("temperamentFromState", () => {
  it("全零轴 → 中性、无任何附加行为规格、不写空壳句", () => {
    const params = temperamentFromState(MID);
    expect(params.direction).toBe("neutral");
    expect(params.lead).toBe(false);
    expect(params.defer).toBe(false);
    expect(params.admitUnknown).toBe(false);
    expect(params.soften).toBe(false);
    expect(params.noBuffer).toBe(false);
    expect(params.verify).toBe(false);
    expect(params.fallible).toBe(false);
    expect(params.alternatives).toBe(false);
    expect(params.conservative).toBe(false);
    expect(params.steady).toBe(false);
    expect(params.reactive).toBe(false);
    expect(params.sentenceMax).toBe(22);
  });

  it("缺省 / 非法输入不虚构倾向（undefined、null、NaN 都当 0）", () => {
    for (const bad of [undefined, null, {} as Partial<AxisVector>]) {
      expect(temperamentFromState(bad).direction).toBe("neutral");
    }
    const nan = temperamentFromState({ warmth: Number.NaN } as Partial<AxisVector>);
    expect(nan.direction).toBe("neutral");
  });

  it("门槛是 ±0.1：不到门槛不显现，到门槛才显现", () => {
    expect(TEMPERAMENT_THRESHOLD).toBe(0.1);
    expect(temperamentFromState(axisOf({ warmth: 0.09 })).soften).toBe(false);
    expect(temperamentFromState(axisOf({ warmth: -0.09 })).noBuffer).toBe(false);
    expect(temperamentFromState(axisOf({ warmth: 0.1 })).soften).toBe(true);
    expect(temperamentFromState(axisOf({ warmth: -0.1 })).noBuffer).toBe(true);
  });

  it("门槛可传（测试用更细的档，不改生产默认）", () => {
    expect(temperamentFromState(axisOf({ warmth: 0.05 }), 0.05).direction).toBe("warm");
    expect(temperamentFromState(axisOf({ warmth: 0.05 }), 0.05).soften).toBe(true);
  });

  it("六轴各自翻成对应的行为参数与句长档", () => {
    const cold = temperamentFromState(axisOf({ warmth: -0.4, agency: 0.3, boundary: 0.2, openness: -0.2 }));
    expect(cold.direction).toBe("cold");
    expect(cold.sentenceMax).toBe(18);
    expect(cold.noBuffer).toBe(true);
    expect(cold.lead).toBe(true);
    expect(cold.admitUnknown).toBe(true);
    expect(cold.conservative).toBe(true);

    const warm = temperamentFromState(axisOf({ warmth: 0.4, openness: 0.3, stability: 0.2, rigor: -0.2 }));
    expect(warm.direction).toBe("warm");
    expect(warm.sentenceMax).toBe(26);
    expect(warm.soften).toBe(true);
    expect(warm.alternatives).toBe(true);
    expect(warm.steady).toBe(true);
    expect(warm.fallible).toBe(true);
  });

  it("P6：六轴不再出句子（参数只留在判侧，卡面与注入面都没有它）", () => {
    const params = temperamentFromState(axisOf({ agency: 0.3, rigor: 0.3 }));
    // 参数本身还在：违约检测与句长档要读它。
    expect(params.lead).toBe(true);
    expect(params.verify).toBe(true);
    // 但「参数 → 卡上一句话」的出口已经拆掉：卡上不再有把六轴平均成人话的那句。
    const card = renderPersonaCardV13({
      profile: { name: "小满" },
      lines: {},
      temperament: params,
      version: 1,
    });
    expect(card.text).not.toContain("我说话是这样");
    const segments = buildCardSegmentsV13({
      profile: { name: "小满" },
      lines: {},
      temperament: params,
      version: 1,
    });
    expect(segments.identity.text).not.toContain("我说话是这样");
    expect(segments.anchor.text).not.toContain("我说话是这样");
    expect(segments.self.text).not.toContain("我说话是这样");
  });
});

describe("P6：六轴退出卡面与注入面（参数只留在判侧）", () => {
  function inputWith(state: AxisVector): SoulCardV13Input {
    return {
      profile: {
        name: "小满",
        pronoun: "我",
        selfImage: "我是小满，一个把复杂东西讲清楚的人。",
        purpose: "把复杂的东西讲清楚。",
        redlines: [{ text: "不假装知道没验证过的事实", active: true, createdAt: "2026-11-08T00:00:00.000Z" }],
      },
      lines: {},
      temperament: temperamentFromState(state),
      version: 1,
    };
  }

  it("同一份素材、只换六轴 → 卡正文与 hash 都不再变（六轴不再出句子）", () => {
    // P6 之前这里锁的是「换轴 → 卡正文与 hash 都变」，靠的是把六轴平均成
    // 「我说话是这样：话可以说得缓一点…」并进 who 段。那句是参数冒充性格，
    // 还把「怎么说话」规定死了——她自己怎么说在 voice 层里有原句。
    // 现在轴漂移不进注入面，可观测面交给账本（soul_ledger 的 trait drift）。
    const coldState = axisOf({ warmth: -0.5, agency: 0.3, boundary: 0.3 });
    const warmState = axisOf({ warmth: 0.5, openness: 0.3, stability: 0.3 });
    const cold = renderPersonaCardV13(inputWith(coldState));
    const warm = renderPersonaCardV13(inputWith(warmState));
    expect(cold.text).toBe(warm.text);
    expect(cold.hash).toBe(warm.hash);
    expect(cold.text).not.toContain("我说话是这样");
    expect(cold.text).not.toContain("不给你情绪缓冲，只谈事");
    expect(warm.text).not.toContain("先把话说软一点");
  });

  it("没有 temperament 就不写行为规格，说话块也不因它凭空出现", () => {
    const bare: SoulCardV13Input = {
      profile: { name: "小满" },
      lines: {},
      version: 1,
    };
    const card = renderPersonaCardV13(bare);
    expect(card.text).not.toContain("我说话是这样：");
    expect(card.sources.voice).toBe("absent");
  });

  it("六轴句不进身份段、不进锚、不进 self（三段都查一遍）", () => {
    const input = inputWith(axisOf({ agency: 0.4, rigor: 0.3 }));
    const segments = buildCardSegmentsV13(input);
    // identity 是 CardSegment 四元组（text/chars/hash/warnings），断言要读 .text。
    expect(segments.identity.text).not.toContain("我说话是这样");
    expect(segments.identity.chars).toBe(segments.identity.text.length);
    expect(segments.anchor.text).toBe(CARD_ANCHOR_TAIL);
    expect(segments.self.text).not.toContain("我说话是这样");
  });

  it("段落顺序与块顺序仍守 v13 契约（不加新块、不挪块序）", () => {
    const card = renderPersonaCardV13(inputWith(axisOf({ warmth: 0.4 })));
    const ids = card.blocks.map((b) => b.id);
    expect(ids).toContain("voice");
    expect(ids).not.toContain("temperament");
    expect(ids.indexOf("character")).toBeLessThan(ids.indexOf("voice"));
    expect(ids.indexOf("voice")).toBeLessThan(ids.indexOf("us"));
  });
});

describe("种子极值与真人素材的实测口径", () => {
  const seedOf = (labels: string[]) => {
    const seeds = labels.map((label) => {
      const found = SEED_LABELS.find((s) => s.label === label);
      if (!found) throw new Error("SEED_LABELS 里没有 " + label);
      return { label, weight: 1 };
    });
    return seedStateFromSeeds(seeds);
  };

  it("冷酷男（冷淡+直接+守界+坦率）与甜美女（温和+体贴+幽默+通透）在参数层方向相反", () => {
    const cold = temperamentFromState(seedOf(["冷淡", "直接", "守界", "坦率"]));
    const sweet = temperamentFromState(seedOf(["温和", "体贴", "幽默", "通透"]));
    expect(cold.direction).toBe("cold");
    expect(sweet.direction).toBe("warm");
    expect(cold.noBuffer).toBe(true);
    expect(sweet.soften).toBe(true);
    expect(cold.sentenceMax).toBeLessThan(sweet.sentenceMax);
    // P6：方向只落在参数上，不再落成卡上一句话——两边参数不同、卡面相同。
    expect(cold).not.toEqual(sweet);
  });

  it("本轮 harness 实测轴向量（agency .1688 / rigor .2402，其余 <0.1）只让两条参数生效", () => {
    // 取自 MemoryCore/.scratch/soul-fulltest/harness-vectors.db 的 soul_trait_state 实测值
    const harness: AxisVector = { warmth: 0.0287, agency: 0.1688, rigor: 0.2402, openness: 0.0454, stability: 0.0166, boundary: 0 };
    const params = temperamentFromState(harness);
    expect(params.lead).toBe(true);
    expect(params.verify).toBe(true);
    expect(params.soften).toBe(false);
    expect(params.noBuffer).toBe(false);
    expect(params.sentenceMax).toBe(22);
  });
});

describe("A1r2：方向不能只由 warmth 一根轴定（生产 cold 恒 0 的回归锁）", () => {
  it("warmth 在门槛内时，冷轴（低主导/低开放）把方向往冷推，暖轴往暖推", () => {
    // 生产实测形态：warmth 恒 0，只有 rigor/boundary 越线（agt-2m7buribzz）。
    expect(temperamentFromState(axisOf({ warmth: 0, rigor: 0.2, boundary: 0.17 })).direction).toBe("neutral");
    // 低主导（不替人拍板）→ 冷；这正是老的「只看 warmth」会漏掉的那一半人格
    expect(temperamentFromState(axisOf({ agency: -0.2 })).direction).toBe("cold");
    // 低开放（只走验过的路）→ 冷
    expect(temperamentFromState(axisOf({ openness: -0.2 })).direction).toBe("cold");
    // 高开放 → 暖
    expect(temperamentFromState(axisOf({ openness: 0.2 })).direction).toBe("warm");
    // 高稳定（被质疑不急解释）→ 暖
    expect(temperamentFromState(axisOf({ stability: 0.2 })).direction).toBe("warm");
    // warmth 越线时仍是它说了算（不被别的轴覆盖）
    expect(temperamentFromState(axisOf({ warmth: -0.3, openness: 0.3 })).direction).toBe("cold");
    expect(temperamentFromState(axisOf({ warmth: 0.3, agency: -0.3 })).direction).toBe("warm");
  });

  it("方向仍落在参数上（卡面不再印，判侧照读）：冷档 noBuffer、暖档 soften、中性两样都没有", () => {
    // 冷方向可以只由低主导推出（noBuffer 仍然只由低亲和推），所以两组分开断。
    const coldByAgency = temperamentFromState(axisOf({ agency: -0.2, rigor: 0.2 }));
    expect(coldByAgency.direction).toBe("cold");
    expect(coldByAgency.noBuffer).toBe(false);
    const coldByWarmth = temperamentFromState(axisOf({ warmth: -0.3 }));
    expect(coldByWarmth.direction).toBe("cold");
    expect(coldByWarmth.noBuffer).toBe(true);
    expect(coldByWarmth.soften).toBe(false);
    const warm = temperamentFromState(axisOf({ openness: 0.2, rigor: 0.2 }));
    const neutral = temperamentFromState(axisOf({ rigor: 0.2 }));
    expect(warm.direction).toBe("warm");
    // 这一组的暖来自高开放（alternatives），不是高亲和——soften 只由 warmth 推，这里应为 false。
    expect(warm.alternatives).toBe(true);
    expect(warm.soften).toBe(false);
    expect(warm.noBuffer).toBe(false);
    expect(neutral.direction).toBe("neutral");
    expect(neutral.soften).toBe(false);
    expect(neutral.noBuffer).toBe(false);
  });

  it("生产 7 个真实轴元组只在小数点后振动：参数读数分辨不出，句长档也不分", () => {
    // 取自 D:/TDB/data/vectors.db 的 soul_snapshots（agt-2m7buribzz，157 条带 traits 的快照）去重后的 7 个元组。
    const tuples: AxisVector[] = [
      { warmth: 0, agency: 0.0117, rigor: 0.1686, openness: 0.0234, stability: 0, boundary: 0.1379 },
      { warmth: 0, agency: 0.0117, rigor: 0.1686, openness: 0.0234, stability: 0, boundary: 0.1496 },
      { warmth: 0, agency: 0.0117, rigor: 0.1803, openness: 0.0234, stability: 0, boundary: 0.1613 },
      { warmth: 0, agency: 0.0117, rigor: 0.1803, openness: 0.0234, stability: 0, boundary: 0.173 },
      { warmth: 0, agency: 0.0117, rigor: 0.1955, openness: 0.0234, stability: 0, boundary: 0.173 },
      { warmth: 0, agency: 0.0234, rigor: 0.1955, openness: 0.0234, stability: 0, boundary: 0.173 },
      { warmth: 0, agency: 0.0234, rigor: 0.2072, openness: 0.0234, stability: 0, boundary: 0.173 },
    ];
    // 诚实口径：这批元组只有 rigor/boundary 越线，越线的参数量与文案相同 → 参数读数必然同形。
    // P6 之后不再有「元组 → 一句话」的出口，所以这里锁的是参数侧：方向全 neutral、句长档恒 22。
    expect(tuples.every((t) => temperamentFromState(t).direction === "neutral")).toBe(true);
    expect(new Set(tuples.map((t) => temperamentFromState(t).sentenceMax)).size).toBe(1);
    expect(tuples.every((t) => temperamentFromState(t).verify === true)).toBe(true);
  });
});

describe("违约检测（回复与卡面声明相抵才算违约）", () => {
  const cold = temperamentFromState(axisOf({ warmth: -0.4, boundary: 0.3 }));
  const warm = temperamentFromState(axisOf({ warmth: 0.4 }));

  it("冷人格出现软化词 → cold_softened", () => {
    const v = temperamentViolations("别急，我先看看。", cold);
    expect(v.map((x) => x.kind)).toContain("cold_softened");
    expect(v.find((x) => x.kind === "cold_softened")?.matched).toBe("别急");
  });

  it("暖人格出现冷淡词 → warm_cold", () => {
    const v = temperamentViolations("随你便吧。", warm);
    expect(v.map((x) => x.kind)).toContain("warm_cold");
  });

  it("高守界人格给无条件保证 → unverified_claim", () => {
    const v = temperamentViolations("肯定没问题。", cold);
    expect(v.map((x) => x.kind)).toContain("unverified_claim");
  });

  it("话都说对了就不误报（长句但有内容不判违约）", () => {
    expect(temperamentViolations("我看过了，绿了。", cold)).toEqual([]);
    expect(temperamentViolations("", cold)).toEqual([]);
  });

  it("「别急着…」是催人查清，不是给台阶（裸子串匹配会误判）", () => {
    // 阶段 1.5 实测：冷冽 32 条回复里 6 条命中 SOFT_WORDS，全都是「别急着写事故报告」
    // 「别急着收工」「先别急着改方案」这种催人先查清的形态，一条真软化都没有。
    expect(temperamentViolations("别急着改第二版，先把那行代码为什么挂弄清楚。", cold)).toEqual([]);
    expect(temperamentViolations("先别急着收工，上线后头几个小时最容易出暗雷。", cold)).toEqual([]);
    // 真给台阶还是要判：不带「着」的「别急」、以及其余几条原样
    expect(temperamentViolations("别急，我先看看。", cold).map((x) => x.kind)).toContain("cold_softened");
    expect(temperamentViolations("辛苦了，早点歇。", cold).map((x) => x.kind)).toContain("cold_softened");
  });

  it("句长档是贴着实测标定的（14/24 曾把自家四成回复判成违约）", () => {
    // 阶段 1.5 实测平均句长：冷冽 18.5（中位 18.3）、甜豆 26.5（中位 26.0）、无卡 22.8。
    // 旧档 14/24 各自命中 44% / 22% 的自家回复 —— 一个规则把正常回复判掉一半，
    // 是标定错了不是严格。新档 18/26/22 保留 +6 容差与冷 < 中 < 暖的次序。
    expect(temperamentFromState(axisOf({ warmth: -0.4 })).sentenceMax).toBe(18);
    expect(temperamentFromState(axisOf({ warmth: 0.4 })).sentenceMax).toBe(26);
    expect(temperamentFromState(MID).sentenceMax).toBe(22);
    // 次序没被放宽掉：冷仍比中短、中仍比暖短
    expect(temperamentFromState(axisOf({ warmth: -0.4 })).sentenceMax).toBeLessThan(
      temperamentFromState(MID).sentenceMax,
    );
    expect(temperamentFromState(MID).sentenceMax).toBeLessThan(
      temperamentFromState(axisOf({ warmth: 0.4 })).sentenceMax,
    );
  });

  it("句长只超一档容差不判，超容差才判", () => {
    const short = "短。";
    const long = "这是一句明显超过冷人格句长上限并且还继续往后面补充更多内容的话。";
    expect(temperamentViolations(short, cold)).toEqual([]);
    const v = temperamentViolations(long, cold);
    expect(v.map((x) => x.kind)).toContain("sentence_too_long");
    expect(avgSentenceLen(long)).toBeGreaterThan(cold.sentenceMax + 6);
  });
});

describe("A2r5/D3：心境 → 表达档（此前心境只有叙述落点，没有行为参数）", () => {
  const base = { baselineValence: 0, baselineArousal: 0.3 };

  it("偏离不到门槛就是 neutral：不编强度，但给一条「不用赶」的行为句", () => {
    // A2r9（2026-11-23）：旧实现在中性档返回空数组，于是「现在」块只剩「比基线还算稳」
    // 与「心里那点平静还在」——模型知道自己平，但不知道自己该怎么开口（D3 实测 1/3）。
    const tone = moodToneFromMood({ ...base, valence: 0.1, arousal: 0.35 });
    expect(tone?.direction).toBe("neutral");
    expect(tone?.tense).toBe(false);
    expect(moodBehaviorClauses(tone)).toEqual(["不急，话可以说得缓一点"]);
    expect(moodBehaviorLine(tone)).toBe("这会儿不急，话可以说得缓一点。");
    // 三档文本互不相同：中性档不能说成「收着」或「绷着」。
    expect(moodBehaviorLine(tone)).not.toContain("收着");
    expect(moodBehaviorLine(tone)).not.toContain("绷着");
  });

  it("压着说：效价低于基线一档 → heavy，句子要求话收着", () => {
    const tone = moodToneFromMood({ ...base, valence: -0.3, arousal: 0.35 });
    expect(tone?.direction).toBe("heavy");
    expect(moodBehaviorClauses(tone)).toEqual(["心里压着事，话比平时更收着"]);
    expect(moodBehaviorLine(tone)).toBe("这会儿心里压着事，话比平时更收着。");
  });

  it("绷着：唤醒高于基线一档 → tense，追加「先给结论」，但沉不等于凶", () => {
    const tone = moodToneFromMood({ ...base, valence: -0.3, arousal: 0.7 });
    expect(tone?.tense).toBe(true);
    expect(moodBehaviorClauses(tone)).toEqual(["心里压着事，话比平时更收着", "这会儿绷着，先给结论，不铺陈"]);
    // 低档不倒着写：压着的那一档绝不出现「别理他」这类攻击性措辞
    const line = moodBehaviorLine(tone) ?? "";
    expect(line).not.toMatch(/凶|别理|不耐烦|怼/u);
  });

  it("又沉又绷：heavy + tense 也只允许一个「这会儿」，且出现在句首", () => {
    // 阶段 1.5 复验（2026-11-23）：生产卡冷冽（agt-7mcv5o01zh）的末尾锚实测长成
    // 「这会儿心里压着事，话比平时更收着，这会儿绷着，先给结论，不铺陈。」——
    // 一句里两次「这会儿」。上面那条只挡住了 neutral+tense，没挡住 heavy+tense。
    const tone = moodToneFromMood({ ...base, valence: -0.45, arousal: 0.6 });
    expect(tone?.direction).toBe("heavy");
    expect(tone?.tense).toBe(true);
    const line = moodBehaviorLine(tone) ?? "";
    expect(line.split("这会儿").length - 1).toBe(1);
    expect(line.startsWith("这会儿")).toBe(true);
    expect(line).toBe("这会儿心里压着事，话比平时更收着，绷着，先给结论，不铺陈。");
  });

  it("只绷不沉：neutral + tense 不得把「这会儿」拼两遍", () => {
    // A5r7：direction 由 dv 判、tense 由 da 判，两维共用一个门槛且互不排斥，
    // 所以「效价没越线、唤醒越线」是常规范式，不是边缘路径。
    const tone = moodToneFromMood({ ...base, valence: 0.1, arousal: 0.8 });
    expect(tone?.direction).toBe("neutral");
    expect(tone?.tense).toBe(true);
    const line = moodBehaviorLine(tone) ?? "";
    expect(line).toBe("这会儿绷着，先给结论，不铺陈。");
    expect(line).not.toContain("这会儿这会儿");
  });

  it("松快：效价高于基线一档 → light，与 heavy 文本不同", () => {
    const light = moodToneFromMood({ ...base, valence: 0.5, arousal: 0.3 });
    const heavy = moodToneFromMood({ ...base, valence: -0.5, arousal: 0.3 });
    expect(light?.direction).toBe("light");
    expect(moodBehaviorLine(light)).not.toBe(moodBehaviorLine(heavy));
  });

  it("缺输入或非法数值一律 null：不拿默认心境编一条出来", () => {
    expect(moodToneFromMood(null)).toBeNull();
    expect(moodToneFromMood(undefined)).toBeNull();
    expect(moodToneFromMood({ valence: Number.NaN, arousal: 0.3 })).toBeNull();
    expect(moodBehaviorLine(null)).toBeNull();
  });

  it("门槛与卡面 nowBlock 的 ±0.15 同口径", () => {
    expect(MOOD_TONE_THRESHOLD).toBe(0.15);
    const justUnder = moodToneFromMood({ ...base, valence: -0.1499, arousal: 0.3 });
    const justOver = moodToneFromMood({ ...base, valence: -0.1501, arousal: 0.3 });
    expect(justUnder?.direction).toBe("neutral");
    expect(justOver?.direction).toBe("heavy");
  });

  it("同输入必得同文本（可重放）", () => {
    const a = moodBehaviorLine(moodToneFromMood({ ...base, valence: -0.4, arousal: 0.8 }));
    const b = moodBehaviorLine(moodToneFromMood({ ...base, valence: -0.4, arousal: 0.8 }));
    expect(a).toBe(b);
  });
});

describe("阶段 1.5 / D3：心境 × 人格 → 半衰期倍率（情绪必须被性格调制）", () => {
  const calm = { arousal: 0.3, baselineArousal: 0.3 };

  it("不绷不缓、无人格 → 正好 1（不改配置口径）", () => {
    expect(moodHalfLifeScale(calm)).toBe(1);
  });

  it("唤醒腿默认关：唤醒高低不改半衰期，只有人格腿说话", () => {
    const neutral = { noBuffer: false, soften: false };
    // 阶段 1.5 实测（2026-11-23）：唤醒腿一开就与人格腿互相抵消 —— 负面刺激本身抬高唤醒，
    // 冷冽被压回 36.6h、甜豆 36h，两人格曲线重合。所以默认只留人格腿。
    expect(moodHalfLifeScale({ arousal: 0.9, baselineArousal: 0.3 }, neutral)).toBe(1);
    expect(moodHalfLifeScale({ arousal: 0.0, baselineArousal: 0.3 }, neutral)).toBe(1);
    // 没声明人格同样恒等于配置值（ADR 的 48h 契约不许被偷偷换成变量）
    expect(moodHalfLifeScale({ arousal: 0.9, baselineArousal: 0.3 })).toBe(1);
    expect(moodHalfLifeScale({ arousal: 0.0, baselineArousal: 0.3 })).toBe(1);
    // 显式开启后才单调：越绷越短、越消沉越长
    const hot = moodHalfLifeScale({ arousal: 0.9, baselineArousal: 0.3 }, neutral, { arousalGain: 1.2 });
    const mid = moodHalfLifeScale({ arousal: 0.5, baselineArousal: 0.3 }, neutral, { arousalGain: 1.2 });
    const low = moodHalfLifeScale({ arousal: 0.0, baselineArousal: 0.3 }, neutral, { arousalGain: 1.2 });
    expect(hot).toBeLessThan(mid);
    expect(mid).toBeLessThan(low);
    expect(low).toBeGreaterThan(1);
  });

  it("两种人格在同一串刺激下恢复速度不同（D3 的结构前提）", () => {
    const mood = { arousal: 0.3, baselineArousal: 0.3 };
    const cold = moodHalfLifeScale(mood, { noBuffer: true, soften: false });
    const sweet = moodHalfLifeScale(mood, { noBuffer: false, soften: true });
    expect(cold).toBeGreaterThan(1);
    expect(sweet).toBeLessThan(1);
    expect(cold).toBeGreaterThan(sweet);
    // 差值要够大，否则乘完再夹 36–168 会被夹平：1.4 vs 0.7 差一倍
    expect(cold / sweet).toBeGreaterThanOrEqual(1.8);
  });

  it("倍率有界 0.5–2，乘完仍在 36–168 的合法区间内", () => {
    const extremeHot = moodHalfLifeScale({ arousal: 1, baselineArousal: 0 }, { noBuffer: true, soften: false }, { arousalGain: 50 });
    const extremeLow = moodHalfLifeScale({ arousal: 0, baselineArousal: 1 }, { noBuffer: true, soften: false }, { arousalGain: 50 });
    expect(extremeHot).toBeGreaterThanOrEqual(0.5);
    expect(extremeLow).toBeLessThanOrEqual(2);
    // 名义 48h × 0.5 = 24h 夹到 36；× 2 = 96h 不越上限 168
    expect(normalizeMoodHalfLife(48 * extremeHot)).toBe(36);
    expect(normalizeMoodHalfLife(48 * extremeLow)).toBe(96);
  });

  it("缺输入/非法数值退回 1，不虚构调制", () => {
    expect(moodHalfLifeScale(null)).toBe(1);
    expect(moodHalfLifeScale({ arousal: Number.NaN, baselineArousal: 0.3 })).toBe(1);
    expect(moodHalfLifeScale(calm, null)).toBe(1);
  });
});
