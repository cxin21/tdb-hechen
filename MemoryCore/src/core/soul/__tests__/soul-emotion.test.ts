/**
 * 自维护人格层（m00527）单测 E：情绪/心境确定性模型。
 *
 * 关注三件事（都是「人格谎言」的高发点）：
 *  1) 情绪必须有对象——L1 只有正文摘要时从首句抽话题短语；抽不到就不写原因，绝不编造对象；
 *  2) 对象抽取的确定性清洗（弹头/引用符/句读/代词/超长截断）；
 *  3) 心境只报相对基线的偏离，不报绝对档位。
 */
import { describe, expect, it } from "vitest";
import {
  deriveEmotionObject,
  emptyMood,
  integrateMood,
  readMood,
  renderMoodLine,
  moodBiasLine,
  objectRecurrence,
  extractAffectReferent,
  counterfactualStance,
  moodAttention,
  moodGrowthGate,
  isReusableAffectObject,
  decayedIntensity,
  isEmotionExpired,
  pickCurrentEmotion,
  moodFocusOf,
  baselineToneOf,
  emotionBehaviorHint,
  pickMoodBlend,
  EMOTION_EXPIRY_INTENSITY,
  type EmotionEvent,
  type SoulMoodState,
} from "../emotion.js";
const NOW = "2026-11-05T02:00:00.000Z";
const CFG = { emotionHalfLifeHours: 3, moodHalfLifeHours: 48, moodDeviationThreshold: 0.2 };

/** 时间推进只靠算 ISO 字符串，不改系统时钟、不 sleep。 */
const addHours = (iso: string, hours: number): string => new Date(Date.parse(iso) + hours * 3600_000).toISOString();

describe("可复用情境对象（2026-11-06 补全：六情绪都要说得出原因）", () => {
  it.each([
    ["builder 微提交任务：t10 adversary 裁决 PASS-WITH-CONCERNS（1 MEDIUM+3 INFO）", "公开裁决"],
    ["裁决 PASS-WITH-CONCERNS（2 LOW+3 INFO），Lead 定夺：C1+C2 必修", "公开裁决"],
    ["除了rerank云端凭据外其他都做，按生产级标准落地并测试", "生产级标准"],
    ["这处不对不是我弄的，你别错怪我", "被错怪"],
    ["他开始不太放心，信不过我这条链路", "他对我的信任"],
  ])("%s → %s", (text, want) => {
    expect(extractAffectReferent(text)).toBe(want);
    expect(isReusableAffectObject(want)).toBe(true);
  });

  it("甩锅类必须先于通用「不对」判，否则委屈永远拿不到原因", () => {
    expect(extractAffectReferent("这里还是不对，但不是我弄的")).toBe("被错怪");
  });
});


describe("整句关系陈述不能当情绪原因（t21/F4）", () => {
  it.each([
    ["他是林夏的师父"],
    ["她就是隔壁组的负责人"],
    ["我和他吵了一架"],
    ["你跟他只是同事"],
    ["用户（姓名未提供）在评审中坚持门禁必须亲手执行"],
    ["我在评审中坚持门禁必须亲手执行"],
  ])("%s → 不是可复用对象", (object) => {
    expect(isReusableAffectObject(object)).toBe(false);
  });

  it.each([["导出报错"], ["这个报错堆栈"], ["公开裁决"], ["生产级标准"], ["他对我的信任"]])(
    "%s → 仍可复用（不许误伤正常短语）",
    (object) => {
      expect(isReusableAffectObject(object)).toBe(true);
    },
  );

  // A2r4（2026-11-23）：同一类脏值换了个载体又回来了——ASCII 技术词/标识符被当成「那个人」。
  // 生产实测 emotion_object 落库就是 degrade，卡面写成「心里那点平静还在，冲着degrade。」。
  it.each([["degrade"], ["deploy"], ["run_code"], ["VERDICT"], ["r62-matrix"], ["AI"]])(
    "%s → 不是可复用对象（技术词/标识符不许当宾语）",
    (object) => {
      expect(isReusableAffectObject(object)).toBe(false);
    },
  );

  // A15（2026-11-24）：生产实测 emotion_object 落库是「用户与 AI 约定」，
  // 卡面写成「心里那点略暖还在，冲着用户与 AI 约定。」——关系的名目被当成了原因。
  it.each([
    ["用户与 AI 约定"],
    ["用户和助手说好的事"],
    ["我和 AI 的约定"],
    ["你与助手之间"],
    ["用户与系统"],
  ])("%s → 不是可复用对象（关系名目不许当原因）", (object) => {
    expect(isReusableAffectObject(object)).toBe(false);
  });

  it("只挡「主体 + 与/和 + 主体」的紧邻写法，正常短语照旧放行", () => {
    for (const s of ["导出报错", "这个报错堆栈", "和团子相处的那个下午", "他在电话里说的"]) {
      expect(isReusableAffectObject(s)).toBe(true);
    }
  });

  it("命中时 readMood 不写原因，只报读数——整句陈述不再被永久写进心境", () => {
    const mood = { valence: -0.15, arousal: 0.2, baselineValence: 0, baselineArousal: 0.3, updatedAt: NOW, sampleCount: 10 };
    const hit = readMood(mood, { emotion: { object: "他是林夏的师父", label: "失望", effectiveIntensity: 0.2 } });
    expect(hit.reason).toBeUndefined();
    const keep = readMood(mood, { emotion: { object: "导出报错", label: "失望", effectiveIntensity: 0.2 } });
    expect(keep.reason).toContain("导出报错");
  });
});

describe("deriveEmotionObject（情绪对象抽取）", () => {
  it("取首句、去弹头与引用符、去尾标点", () => {
    const out = deriveEmotionObject("- [strict_rule] 「何晨要求先取证」，否则不许改代码。第二句忽略");
    expect(out.startsWith("何晨要求先取证")).toBe(true);
    expect(out).not.toContain("第二句");
    expect(out).not.toContain("。");
    expect(deriveEmotionObject("* 召回链路漏投影")).toBe("召回链路漏投影");
  });

  it("空/纯代词/超短 → 空串（没有对象就不算情绪）", () => {
    expect(deriveEmotionObject(null)).toBe("");
    expect(deriveEmotionObject("   ")).toBe("");
    expect(deriveEmotionObject("用户")).toBe("");
    expect(deriveEmotionObject("我")).toBe("");
    expect(deriveEmotionObject("。")).toBe("");
  });

  it("超长原句不截断充数：超过 24 字直接不算对象（不把整段记录搬进 prompt）", () => {
    // 去掉句内标点，确保测的是「长度上界」而不是「在首个分句被切开」。
    expect(deriveEmotionObject("我在云文库窄栏重设计中确立了取舍先留白再压缩层级最后再谈动效与配色的细节")).toBe("");
  });

  it("按首个中文标点截断：逗号/顿号/冒号也算分句边界", () => {
    expect(deriveEmotionObject("召回链路漏投影，下一轮再修")).toBe("召回链路漏投影");
    expect(deriveEmotionObject("何晨要求先取证：不许改代码")).toBe("何晨要求先取证");
    expect(deriveEmotionObject("注入预算、裁剪顺序都重排了")).toBe("注入预算");
  });

  it("指令式开头剥掉：必须/需要/应该/请… 不是情绪原因", () => {
    expect(deriveEmotionObject("必须把召回链路修好")).toBe("把召回链路修好");
    expect(deriveEmotionObject("请你先取证，再改代码")).toBe("你先取证");
    expect(deriveEmotionObject("应该先看实测数字")).toBe("先看实测数字");
  });

  it("泛化指代拒绝当锚：这件事/这个问题不是对象", () => {
    expect(deriveEmotionObject("这件事")).toBe("");
    expect(deriveEmotionObject("这个问题")).toBe("");
    expect(isReusableAffectObject("这件事")).toBe(false);
    expect(isReusableAffectObject("上述问题")).toBe(false);
  });

  it("21–24 字的原句不再落进「截断后仍超上界」的死区", () => {
    // 21–24 字：旧实现原样返回（≤24），却被可复用判据的 20 字上界整句拒掉。
    const raw22 = "他把注入预算和裁剪顺序连同人格层次序一起重排";
    expect(raw22.length).toBeGreaterThanOrEqual(21);
    expect(isReusableAffectObject(deriveEmotionObject(raw22))).toBe(true);
    const raw24 = "这处改动把注入预算与裁剪顺序连同层次序一起重排了";
    expect(raw24.length).toBeLessThanOrEqual(24);
    expect(isReusableAffectObject(deriveEmotionObject(raw24))).toBe(true);
  });

  it("句尾征询剥掉，但整句不丢（S13 生产：「…就别催我干活了 行吗」）", () => {
    // 剥尾巴之前：整句 18 字 ≤24，原样当对象，卡面印成「心里那点踏实还在，冲着…行吗」。
    const tail = deriveEmotionObject("以后晚上十点以后就别催我干活了 行吗");
    expect(tail).toBe("以后晚上十点以后就别催我干活了");
    expect(tail.endsWith("吗")).toBe(false);
    // 只剥尾巴不整句丢弃：丢成空串会让「现在」块退回「心里那点X还在。」，对象锚消失。
    expect(tail).not.toBe("");
    // 其他征询尾巴同一条尺子；真陈述句一个字不动。
    expect(deriveEmotionObject("周末陪我聊会儿好吗")).toBe("周末陪我聊会儿");
    expect(deriveEmotionObject("这个报错堆栈")).toBe("这个报错堆栈");
  });

  it("括号内的分隔符不是句界（P6 生产：「P5 三层（卡面瘦身、注入面四段…）」）", () => {
    // 生产实测 soul_state.emotion_object 落库是「P5 三层（卡面瘦身」——顿号在括号里，
    // 按旧口径硬切会把左括号留在句尾、右括号扔掉，卡面印成开着的括号。
    const raw = "P5 三层（卡面瘦身、注入面四段）已完成";
    expect(deriveEmotionObject(raw)).toBe("P5 三层（卡面瘦身、注入面四段）已完成");
    // 括号外的分隔符照旧切。
    expect(deriveEmotionObject("P5 三层（卡面瘦身）已完成，下一轮再说")).toBe("P5 三层（卡面瘦身）已完成");
    // 长度门不变：括号内写得再完整，整串超 24 字照样不算对象。
    expect(deriveEmotionObject("P5 三层（卡面瘦身、注入面四段、value-gate 判据）已完成")).toBe("");
    // 括号没配平就不算对象：宁可没有原因，也不让开着的括号进卡面。
    expect(deriveEmotionObject("P5 三层（卡面瘦身")).toBe("");
    // 多出来的右括号是上游剥弹头的残留：剥掉它，整句照常当对象。
    expect(deriveEmotionObject("召回链路漏投影）")).toBe("召回链路漏投影");
    // 书名号与引号同样配平。
    expect(deriveEmotionObject("《请购执行明细报表》的口径，下一轮再定")).toBe("《请购执行明细报表》的口径");
    // 开头的「会被弹头剥离掉，残留的」按孤立右括号丢弃 —— 结果读起来仍是那条短语。
    expect(deriveEmotionObject("「卡面瘦身」这件事，先放着")).toBe("卡面瘦身这件事");
  });
});

describe("情绪 → 心境（读面）", () => {
  const ev = (over: Partial<EmotionEvent> = {}): EmotionEvent => ({
    id: "e1",
    at: NOW,
    object: "召回精度",
    label: "恼火",
    valence: -0.5,
    arousal: 0.45,
    intensity: 0.6,
    halfLifeHours: CFG.emotionHalfLifeHours,
    ...over,
  });
  const mood = (over: Partial<SoulMoodState> = {}): SoulMoodState => ({
    valence: -0.4,
    arousal: 0.45,
    baselineValence: 0,
    baselineArousal: 0.3,
    updatedAt: NOW,
    sampleCount: 5,
    ...over,
  });

  it("readMood：有可复用对象才写原因；对象不可复用就不编", () => {
    const r = readMood(mood(), { threshold: 0.15, emotion: { object: "召回精度", label: "恼火", effectiveIntensity: 0.6 } });
    expect(r.phrase).toContain("比基线偏沉");
    expect(r.reason).toContain("因为「召回精度」反复出问题");
    const none = readMood(mood(), { threshold: 0.15, emotion: { object: "最近一次否定", label: "恼火", effectiveIntensity: 0.6 } });
    expect(none.reason).toBeUndefined();
  });

  it("readMood：强度衰减过半改说「正在消退」，但不把原因藏掉", () => {
    const fading = readMood(mood(), { threshold: 0.15, emotion: { object: "召回精度", label: "恼火", effectiveIntensity: 0.2 } });
    expect(fading.reason).toContain("因为「召回精度」正在消退");
  });

  it("情绪 → 心境：一条负向读数把心境推离基线，但不被单次拉满", () => {
    const m = integrateMood(emptyMood(NOW), [ev()], NOW, CFG);
    expect(m.valence).toBeLessThan(0);
    expect(Math.abs(m.valence - m.baselineValence)).toBeLessThan(0.5);
    expect(m.sampleCount).toBeGreaterThan(0);
  });

  it("心境无对象也成立：没有事件时回归基线，短语是「比基线平稳」", () => {
    const settled = integrateMood(emptyMood(NOW), [], NOW, CFG);
    expect(readMood(settled, { threshold: 0.15 }).phrase).toContain("比基线平稳");
  });

  it("renderMoodLine：没有存活情绪给底子行，没有样本时明说还没有底子", () => {
    expect(renderMoodLine(mood())).toContain("近期心境：");
    expect(renderMoodLine(mood({ sampleCount: 0, valence: 0, baselineValence: 0 }))).toContain("还没有形成可说的底子");
  });

  it("baselineToneOf：四档按偏离绝对值，水位同时偏低/偏高时不把「低」说成「平静」", () => {
    expect(baselineToneOf({ valence: -0.6, baselineValence: 0, sampleCount: 5 }).text).toBe("底子很沉");
    expect(baselineToneOf({ valence: -0.3, baselineValence: 0, sampleCount: 5 }).text).toBe("底子偏沉");
    expect(baselineToneOf({ valence: -0.15, baselineValence: 0, sampleCount: 5 }).text).toBe("底子略偏沉");
    expect(baselineToneOf({ valence: 0.05, baselineValence: 0, sampleCount: 5 }).text).toBe("底子平静");
    expect(baselineToneOf({ valence: -0.55, baselineValence: -0.55, sampleCount: 5 }).text).toBe("底子偏低");
    expect(baselineToneOf({ valence: 0.55, baselineValence: 0.55, sampleCount: 5 }).text).toBe("底子偏高");
    expect(baselineToneOf({ valence: 0, baselineValence: 0, sampleCount: 0 }).text).toBe("还没有形成可说的底子");
  });

  it("混合情绪：主标签之外还剩一条时写成复合名，而不是只报一个标签", () => {
    const blended = mood({ emotion: { object: "假绿", label: "愧疚", intensity: 0.7, at: NOW }, blend: { label: "着急", intensity: 0.5 } });
    expect(renderMoodLine(blended, { threshold: 0.15 })).toContain("愧疚里带着着急（懊恼）");
    const weak = mood({ emotion: { object: "假绿", label: "愧疚", intensity: 0.7, at: NOW }, blend: { label: "着急", intensity: 0.2 } });
    expect(renderMoodLine(weak, { threshold: 0.15 })).not.toContain("里带着");
  });

it("pickMoodBlend：只取衰减后仍到门的另一条标签，主标签与不到门的都不算", () => {
    const ev = (label: string, valence: number, minutesAgo: number): EmotionEvent => ({
      id: label + minutesAgo,
      at: new Date(Date.parse(NOW) - minutesAgo * 60000).toISOString(),
      object: "假绿",
      label,
      valence,
      arousal: 0.5,
      intensity: Math.abs(valence),
      halfLifeHours: 3,
    });
    // 主标签自己不参与；第二强（0.5）胜过第三强（0.35）。
    const picked = pickMoodBlend({
      primaryLabel: "愧疚",
      readings: [ev("愧疚", -0.7, 0), ev("着急", 0.5, 0), ev("烦躁", -0.35, 0)],
      now: NOW,
    });
    expect(picked).toEqual({ label: "着急", intensity: 0.5 });
    // 没有主标签就没有「带着」——主情绪缺席时不能凭第二条独自成段。
    expect(pickMoodBlend({ primaryLabel: "", readings: [ev("着急", 0.5, 0)], now: NOW })).toBeUndefined();
    // 衰减：三条半衰期前的一条再强也掉到门下（0.9 -> 0.1125）。
    expect(pickMoodBlend({ primaryLabel: "愧疚", readings: [ev("着急", 0.9, 3 * 3 * 60)], now: NOW })).toBeUndefined();
  });
  it("情绪给一个当场做得到的动作，且只在对象可复用时给（不写无来由的行为指令）", () => {
    const shy = mood({ emotion: { object: "假绿", label: "害羞", intensity: 0.8, at: NOW } });
    expect(renderMoodLine(shy, { threshold: 0.15 })).toContain("先摆证据");
    const noObject = mood({ emotion: { object: "", label: "害羞", intensity: 0.8, at: NOW } });
    expect(renderMoodLine(noObject, { threshold: 0.15 })).not.toContain("先摆证据");
  });

  it("心境、复发立场、行为提示三句之间不粘在一起", () => {
    const stanceMood = mood({
      emotion: { object: "假绿", label: "害羞", intensity: 0.8, at: NOW },
      objectStance: "先核对修复是否还在，再决定要不要挡",
    });
    const line = renderMoodLine(stanceMood, { threshold: 0.15 });
    expect(line).toContain("要不要挡。此刻先摆证据");
    expect(line).not.toContain("要不要挡此刻先摆证据");
    expect(line.endsWith("。")).toBe(true);
  });

  it("焦点覆盖全部标签：24 个标签只有「平静」不偏", () => {
    const labels = [
      "振奋", "踏实", "笃定", "悬着", "恼火", "失望", "不安", "愧疚",
      "害羞", "委屈", "开心", "安心", "感激", "自豪", "着急", "无奈",
      "意外", "平静", "释然", "尴尬", "失落", "烦躁", "欣慰", "同情",
    ];
    expect(labels).toHaveLength(24);
    for (const label of labels) {
      if (label === "平静") expect(moodFocusOf(label)).toBe("none");
      else expect(moodFocusOf(label)).not.toBe("none");
    }
  });

  it("情绪决定注意力方向：在场情绪优先，退场后看历史标签，假对象不偏", () => {
    expect(moodAttention(mood({ emotion: { object: "召回精度", label: "愧疚", intensity: 0.5, at: NOW } }))).toEqual({ object: "召回精度", focus: "self" });
    expect(moodAttention(mood({ historyEmotion: { object: "召回精度", label: "恼火", at: NOW } }))).toEqual({ object: "召回精度", focus: "conflict" });
    expect(moodAttention(mood({ emotion: { object: "你说", label: "愧疚", intensity: 0.5, at: NOW } }))).toEqual({ object: "", focus: "none" });
  });

  it("情绪门：自我向没修好先修、修复后放行、冲突向不收口不重写立场", () => {
    expect(moodGrowthGate({ focus: "self", object: "召回精度", count: 2, repaired: false })?.code).toBe("mood_defer_self");
    expect(moodGrowthGate({ focus: "self", object: "召回精度", count: 2, repaired: true })).toBeNull();
    expect(moodGrowthGate({ focus: "conflict", object: "召回精度", count: 3, repaired: false })?.code).toBe("mood_defer_conflict");
    expect(moodGrowthGate({ focus: "self", object: "召回精度", count: 1, repaired: false })).toBeNull();
    expect(moodGrowthGate({ focus: "self", object: "", count: 5, repaired: false })).toBeNull();
  });

  it("心境影响判断：偏移够大且有对象才给一次倾向，复发过才越过偏移门（r6a2）", () => {
    const twice = [
      { object: "召回精度", intensity: 0.6, at: NOW, repaired: false, valence: -0.6 },
      { object: "召回精度", intensity: 0.55, at: NOW, repaired: false, valence: -0.5 },
    ] as never;
    const once = [{ object: "召回精度", intensity: 0.5, at: NOW, repaired: false, valence: -0.5 }] as never;
    const flat = mood({ valence: -0.02, baselineValence: 0 });
    expect(moodBiasLine(flat, { episode: { object: "召回精度", valence: -0.5 }, hits: once })).toBeNull();
    expect(moodBiasLine(flat, { episode: { object: "召回精度", valence: -0.5 }, hits: twice })).toContain("此刻面对「召回精度」");
    expect(moodBiasLine(mood(), { episode: { object: "召回精度", valence: -0.5 } })).toContain("我更防着「召回精度」");
    expect(moodBiasLine(flat, { episode: { object: "", valence: -0.5 } })).toBeNull();
  });

  it("同一对象再次出现：次数与修复会让判断可观测地不同", () => {
    const rec = objectRecurrence([
      { object: "召回精度", intensity: 0.6, at: NOW, repaired: false },
      { object: "召回精度", intensity: 0.55, at: NOW, repaired: false },
    ] as never, "召回精度");
    expect(rec.count).toBe(2);
    expect(rec.stance).toBe("同类再出现先挡一下");
    const repaired = objectRecurrence([
      { object: "召回精度", intensity: 0.6, at: NOW, repaired: true },
    ] as never, "召回精度");
    expect(repaired.repaired).toBe(true);
    expect(repaired.stance).toContain("先核对修复是否还在");
    expect(objectRecurrence([], "召回精度").stance).toBe("没有这段史，按事本身判断");
  });

  it("反事实：同一句「先做还是先核」，有史和没有史判断不同", () => {
    const hits = [
      { object: "召回精度", intensity: 0.6, at: NOW, repaired: false },
      { object: "召回精度", intensity: 0.55, at: NOW, repaired: false },
    ] as never;
    const cf = counterfactualStance("召回精度", hits);
    expect(cf.differs).toBe(true);
    expect(cf.withHistory).not.toBe(cf.withoutHistory);
    expect(counterfactualStance("召回精度", []).differs).toBe(false);
  });
});
describe("情绪生命周期（2026-12-07）：读数不做代码侧衰减，过期只看强度与年龄", () => {
  const ev = (over: Partial<EmotionEvent> = {}): EmotionEvent => ({
    id: "e-life",
    at: NOW,
    object: "假绿",
    label: "愧疚",
    valence: -0.5,
    arousal: 0.4,
    intensity: 0.6,
    halfLifeHours: CFG.emotionHalfLifeHours,
    ...over,
  });

  it("decayedIntensity：半衰期整点退一半；时间不前进不放大；时间读不懂按 0", () => {
    const e = { intensity: 1, at: NOW, halfLifeHours: 4 };
    expect(decayedIntensity(e, addHours(NOW, 4))).toBeCloseTo(0.5, 6);
    expect(decayedIntensity(e, NOW)).toBeCloseTo(1, 6);
    expect(decayedIntensity(e, addHours(NOW, -1))).toBeCloseTo(1, 6);
    expect(decayedIntensity({ intensity: 1, at: "not-a-date", halfLifeHours: 4 }, NOW)).toBe(0);
  });

  it("事件到期：强度衰减到阈值以下、或年龄超过 6 个半衰期，都不再是「此刻的原因」", () => {
    const e = ev();
    expect(isEmotionExpired(e, NOW)).toBe(false);
    expect(isEmotionExpired({ ...e, at: addHours(NOW, -2), intensity: 0.6 }, NOW)).toBe(false);
    expect(isEmotionExpired({ ...e, at: addHours(NOW, -2), intensity: 0.01 }, NOW)).toBe(true);
    expect(isEmotionExpired({ ...e, at: addHours(NOW, -48) }, NOW)).toBe(true);
    expect(isEmotionExpired({ ...e, at: "not-a-date" }, NOW)).toBe(true);
    expect(EMOTION_EXPIRY_INTENSITY).toBeLessThan(0.1);
  });

  it("挑「此刻在场」的那条：活着的优先，过期的不当原因、退回 undefined（只写心境不写原因）", () => {
    const fresh = ev();
    expect(pickCurrentEmotion([fresh], undefined, NOW)?.label).toBe("愧疚");
    expect(pickCurrentEmotion([{ ...fresh, at: addHours(NOW, -48) }], undefined, NOW)).toBeUndefined();
    expect(pickCurrentEmotion([{ ...fresh, object: "最近一次否定" }], undefined, NOW)).toBeUndefined();
    expect(pickCurrentEmotion([], fresh, NOW)?.label).toBe("愧疚");
  });
});

describe("A2r4：向中立的收缩只折进先验，不乘在新事件上", () => {
  // 旧写法把 healFactor 乘在 nextValence（= 先验与新事件的加权平均）上，
  // 于是「停服越久，回来第一条感受越淡」：168h 剩 79.4%、504h 剩 50%、5040h 剩 0.1%。
  // 那不是忘记过去，是把当下按历史打折。现在收缩只作用于先验项（旧残留）。
  const EMPTY = {
    valence: 0,
    arousal: 0.3,
    baselineValence: 0,
    baselineArousal: 0.3,
    updatedAt: NOW,
    sampleCount: 20,
  };
  const firstAfter = (gapHours: number): number => {
    const later = new Date(Date.parse(NOW) + gapHours * 3_600_000).toISOString();
    const next = integrateMood(
      EMPTY,
      [
        {
          id: "e-heal",
          at: later,
          object: "导出报错",
          label: "失望",
          valence: -1,
          arousal: 0.6,
          intensity: 1,
          appraisal: {},
        } as never,
      ],
      later,
      { moodHalfLifeHours: 48 },
    );
    return next.valence;
  };

  it("空窗再久，第一条真情绪也不被削：绝对值随空窗单调变大（旧行为正好相反）", () => {
    const v10 = firstAfter(10);
    const v1000 = firstAfter(1000);
    const v5000 = firstAfter(5000);
    // 先验是 0、新事件权重是 1（刚发生未衰减），新值 = -1 × 1 / (priorWeight + 1)：
    // 空窗越长 priorWeight 越小，新值越接近 -1。
    expect(v10).toBeLessThan(-0.5);
    expect(Math.abs(v1000)).toBeGreaterThanOrEqual(Math.abs(v10));
    expect(Math.abs(v5000)).toBeGreaterThanOrEqual(Math.abs(v1000));
    // 5000h 后先验权重已衰减到 ~1e-45，新值贴到 -1（clamp 边界）——这正是「不被稀释」的极端形态。
    expect(v5000).toBeLessThanOrEqual(-0.99);
  });

  it("新情绪不被稀释：空窗 5040h 后那条 -1 的事件仍压得住 0 先验", () => {
    expect(Math.abs(firstAfter(5040))).toBeGreaterThan(0.5);
  });
});

describe("A2r5：基线不跟着空窗一起塌（否则 dev 结构性恒 0）", () => {
  // 上一版把 healFactor 也乘进 baselineValence，再拿它当 EMA 左端：静默期基线自己往 0 收缩，
  // 一条事件都没有时也在漂 —— 与 integrateMood 里「基线只能被证据推动」那句正面冲突。
  // 更严重的后果是 soul_state 里 valence 与 baseline 同源起手的 agent，dev 恒为 0，
  // 心境分档永远不触发（生产 9 行里 7 行如此）。
  const BASE = {
    valence: -0.8,
    arousal: 0.5,
    baselineValence: -0.5,
    baselineArousal: 0.3,
    updatedAt: NOW,
    sampleCount: 20,
  };
  const run = (gapHours: number, events: unknown[] = []) => {
    const later = new Date(Date.parse(NOW) + gapHours * 3_600_000).toISOString();
    return integrateMood(BASE, events as never[], later, { moodHalfLifeHours: 48 });
  };

  // A2r5 收口（2026-11-23，第二次）：上一版这里写的是「静默期基线一点不动」，
  // 与 A2 那条「静默期基线向中立收缩」的用例（soul-mood-baseline-cadence.test.ts）
  // 正面冲突，而 A2 才是文档口径（基线不是常量，只是慢）。所以拆成两条腿各钉各的：
  //   收缩腿 —— 静默期只按 2^(-dt/504) 收，收多少由墙钟决定；
  //   证据腿 —— 每吸收一条事件推进 α=0.02，与空窗长短无关（旧实现把 α 摊到 dt 上）。
  it("收缩腿：静默期基线只按 2^(-dt/504) 收，不多漂也不少漂", () => {
    for (const h of [24, 168, 504, 5040]) {
      expect(run(h).baselineValence).toBeCloseTo(-0.5 * Math.pow(2, -h / 504), 6);
    }
  });

  it("证据腿：每条事件推进 α=0.02，不被空窗放大", () => {
    const ev = [
      { id: "e-a2r5", at: NOW, object: "导出报错", label: "失望", valence: -1, arousal: 0.6, intensity: 1, appraisal: {} },
    ];
    // 判据写成「证据贡献占（新读数 − 收缩后基线）的比例」= α，因为空窗越长
    // 收缩后基线与目标值差距越大，只看绝对位移会把收缩腿误读成证据腿。
    for (const h of [1, 168, 5040]) {
      const later = new Date(Date.parse(NOW) + h * 3_600_000).toISOString();
      const m = integrateMood(BASE, ev.map((e) => ({ ...e, at: later })) as never, later, { moodHalfLifeHours: 48 });
      const healedBase = -0.5 * Math.pow(2, -h / 504);
      const evidenceShare = (m.baselineValence - healedBase) / (m.valence - healedBase);
      expect(evidenceShare, `h=${h} 的证据腿比例`).toBeCloseTo(0.02, 6);
    }
    // 而没有证据的 agent，valence 与 baseline 同源起手，dev 恒 0 是设计（不是公式坏了）：
    // 「没有证据就不该有偏离」。有证据之后 dev 立刻由证据决定。
    const later = new Date(Date.parse(NOW) + 5040 * 3_600_000).toISOString();
    const far = integrateMood(BASE, ev.map((e) => ({ ...e, at: later })) as never, later, { moodHalfLifeHours: 48 });
    expect(Math.abs(far.valence - far.baselineValence)).toBeGreaterThan(0.2);
  });
});



