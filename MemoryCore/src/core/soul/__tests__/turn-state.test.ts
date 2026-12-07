import { describe, expect, it } from "vitest";
import { renderSoulTurnState, assembleTurnState } from "../turn-state.js";
import { PERSONA_TURN_MAX_CHARS } from "../traits.js";
import type { SoulCalibrationOutcome, SoulCalibrationRow } from "../../store/soul-event-types.js";

/**
 * t26 / P4：每轮尾巴用 soul_calibration 写一句按域把握。
 * 预算 400 是硬的：校准句整条放不下就整条丢，不留半句。
 *
 * ADR-0032（2026-12-07）：离散 flags（tone / initiative / repairFirst / evidenceStrict /
 * disclosure / uncertainty / goalReminder / reconnect）与由偏离派生的档位词（略沉 / 偏暖 / 平静）
 * 已随一次切换退场——它们是「由数值派生的结论」，注入面只交事实（m01467）。
 * 本文件因此只断言两样东西：处境行的文本，与 mood 的数值/label 原样带出。
 */

function cal(
  domain: string,
  predicted: number,
  outcome: SoulCalibrationOutcome,
  index: number,
): SoulCalibrationRow {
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

function rows(predicted: number, outcome: SoulCalibrationOutcome, count: number): SoulCalibrationRow[] {
  return Array.from({ length: count }, (_, i) => cal("测试", predicted, outcome, i + 1));
}

describe("turn 尾巴：心境 + 未完的事 + 可选校准句", () => {
  it("没有校准：输出与旧口径逐字节一致，不多写「把握」", () => {
    const result = renderSoulTurnState({
      moodLine: "心里有点沉",
      openLoops: ["把票关了", "把说明改短"],
    });
    expect(result.text).toBe("心里有点沉\n未完的事：把票关了；把说明改短");
    expect(result.text).not.toContain("把握");
    expect(result.openLoops).toEqual(["把票关了", "把说明改短"]);
  });

  it("有校准：心境在前，校准句以「记得：」接在未完的事后面", () => {
    const result = renderSoulTurnState({
      moodLine: "心里有点沉",
      openLoops: ["把票关了"],
      calibration: rows(0.5, "success", 3),
    });
    const lines = result.text.split("\n");
    expect(lines[0]).toBe("心里有点沉");
    expect(lines[1]).toBe("未完的事：把票关了");
    expect(lines[2]).toContain("记得：在测试上，我给自己半成把握，3 次里成了 3 次。");
    expect(result.text.length).toBeLessThanOrEqual(PERSONA_TURN_MAX_CHARS);
  });

  it("校准全错：写「没成」，把握度不升", () => {
    const result = renderSoulTurnState({
      moodLine: "心里有点沉",
      openLoops: [],
      calibration: rows(0.8, "fail", 3),
    });
    expect(result.text).toContain("记得：在测试上，我给自己八成把握，3 次里没成 3 次。");
    expect(result.text).toContain("报得比实际高约 0.80");
  });

  it("预算 400：校准句整条放不下就整条丢，绝不截半句", () => {
    const mood = "沉".repeat(PERSONA_TURN_MAX_CHARS - 10);
    const result = renderSoulTurnState({
      moodLine: mood,
      openLoops: ["把票关了"],
      calibration: rows(0.5, "success", 3),
    });
    expect(result.text.length).toBeLessThanOrEqual(PERSONA_TURN_MAX_CHARS);
    expect(result.text).not.toContain("记得：");
  });
});

const NL = String.fromCharCode(10);

const RT_TENANT = { teamId: "t1", userId: "u1", agentId: "a1" };
const RT_NOW = "2026-11-12T00:00:00.000Z";

function rtMood(overrides: Record<string, unknown> = {}) {
  return {
    team_id: "t1", user_id: "u1", agent_id: "a1",
    label: "平稳", valence: 0.8, arousal: 0.4, intensity: 0.6,
    half_life_hours: 36,
    cause_event_ids_json: JSON.stringify(["ev-m1"]),
    updated_at: "2026-11-11T00:00:00.000Z",
    ...overrides,
  };
}
function rtGoal(overrides: Record<string, unknown> = {}) {
  return {
    goal_id: "g1", team_id: "t1", user_id: "u1", agent_id: "a1",
    owner: "joint", kind: "commitment", title: "把说明改短", why: "一句一件事",
    status: "active", priority: 1, progress: 0, due_at: "2026-11-12T12:00:00.000Z",
    parent_goal_id: null, source_event_id: "ev-g1", success_criteria: "验收通过",
    blocked_reason: "", abandon_reason: "", valid_from: RT_NOW, valid_to: null,
    confidence: 0.9, created_at: RT_NOW, updated_at: RT_NOW,
    ...overrides,
  };
}
function rtRel(overrides: Record<string, unknown> = {}) {
  return {
    relId: "r1", subjKey: "p_A", pred: "信任", objKey: "p_B", objName: "",
    validTo: null, direction: "mutual", eventId: "ev-r1", status: "active",
    ...overrides,
  };
}
function rtPerson(key: string, name: string) {
  return { personKey: key, displayName: name, mergedInto: undefined };
}
function rtStore(overrides: Record<string, unknown> = {}) {
  return {
    readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, sampleCount: 5, updatedAt: RT_NOW }),
    readSoulMoodState: async () => rtMood(),
    listSoulGoals: async () => [],
    getSoulWorkingState: async () => null,
    listSoulPersonRelations: async () => [],
    listSoulPersons: async () => [],
    listSoulPersonStates: async () => [],
    ...overrides,
  };
}

describe("assembleTurnState（issue #180 §6：只读运行时状态装配）", () => {
/**
 * ADR-0042：久别这件事必须带得回时刻与原话。
 * 以前这一档只有「有一阵没听见他」——没有量值、也无法核对，因为 silenceHours 只有布尔消费者。
 */
describe("在场感：处境行给出带时刻的逐字原话", () => {
  const NOW = "2026-11-12T12:00:00.000Z";
  const episodeStore = (episodes: unknown[]) => rtStore({ listSoulEpisodes: async () => episodes });

  it("27 小时前他说过一句：处境行印出时刻与原话", async () => {
    const store = episodeStore([
      { at: "2026-11-11T08:30:00.000Z", quote: { role: "user", text: "先把结论给我", recordId: "r2" } },
    ]);
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: NOW });
    expect(s.dynamicText).toContain("上次说话：11-11 16:30「先把结论给我」");
    expect(s.dynamicText).not.toContain("有一阵没听见他");
  });

  it("三小时前说过：不印久别", async () => {
    const store = episodeStore([
      { at: "2026-11-12T09:00:00.000Z", quote: { role: "user", text: "跑一遍", recordId: "r3" } },
    ]);
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: NOW });
    expect(s.dynamicText).not.toContain("上次说话");
  });

  it("只有她自己说过话：不回显（不自问自答）", async () => {
    const store = episodeStore([
      { at: "2026-11-10T08:30:00.000Z", quote: { role: "assistant", text: "我把结论给你", recordId: "r4" } },
    ]);
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: NOW });
    expect(s.dynamicText).not.toContain("上次说话");
  });

  it("红线明说别主动开口：久别这行一起压掉", async () => {
    const store = episodeStore([
      { at: "2026-11-11T08:30:00.000Z", quote: { role: "user", text: "先把结论给我", recordId: "r2" } },
    ]);
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: NOW, redlines: ["别主动找他"] });
    expect(s.dynamicText).not.toContain("上次说话");
  });

  it("store 没有事件读面：整行不写，也不编一句空话补位", async () => {
    const s = await assembleTurnState({ store: rtStore(), tenant: RT_TENANT, now: NOW });
    expect(s.dynamicText).not.toContain("上次说话");
    expect(s.dynamicText).not.toContain("有一阵没听见他");
  });
});

  it("衰减公式：effective = baseline + (stored - baseline) * 2^(-dt / half_life)（与 emotion.ts 同口径）", async () => {
    const store = rtStore({
      readSoulMoodState: async () => rtMood({ valence: 0.8, half_life_hours: 36, updated_at: "2026-11-10T12:00:00.000Z" }),
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.mood.valence).toBeCloseTo(0 + (0.8 - 0) * Math.pow(2, -36 / 36), 6);
    expect(s.mood.derived).toBe(false);
    expect(s.mood.stale).toBe(false);
    expect(s.asOf).toBe(RT_NOW);
    expect(typeof s.stateHash).toBe("string");
    expect(s.evidenceIds).toContain("ev-m1");
  });

  it("soul_mood_state 缺失：回退 soul_state，标 derived:true，不伪造 mood 行", async () => {
    const store = rtStore({
      readSoulMoodState: async () => null,
      readSoulState: async () => ({ valence: -0.2, arousal: 0.5, baselineValence: 0, baselineArousal: 0.3, sampleCount: 3, updatedAt: RT_NOW }),
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.mood.derived).toBe(true);
    expect(s.mood.valence).toBe(-0.2);
  });

  it("超过 6 个半衰期标 stale，只给中性底色", async () => {
    const store = rtStore({
      readSoulMoodState: async () => rtMood({ valence: 0.9, half_life_hours: 12, updated_at: "2026-11-08T00:00:00.000Z" }),
      readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0.1, baselineArousal: 0.3, sampleCount: 5, updatedAt: RT_NOW }),
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.mood.stale).toBe(true);
    expect(s.mood.valence).toBe(0.1);
  });

  it("label 是读数原文：不改写成档位词（ADR-0032：名由模型给，不由代码按偏离重算）", async () => {
    const store = rtStore({
      readSoulState: async () => ({ valence: 0.3, arousal: 0.3, baselineValence: 0.49, baselineArousal: 0.45, sampleCount: 204, updatedAt: RT_NOW }),
      readSoulMoodState: async () => rtMood({ label: "平静", valence: 0.2999, half_life_hours: 48, updated_at: RT_NOW }),
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    // 偏离仍算给你（数值是事实），但 label 不再被换成「略沉」那种派生档。
    expect(s.mood.valence - 0.49).toBeCloseTo(-0.1901, 3);
    expect(s.mood.label).toBe("平静");
  });

  it("label 为空时原样为空：不补「平静」这种占位名", async () => {
    const store = rtStore({ readSoulMoodState: async () => rtMood({ label: "", valence: 0.1 }) });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.mood.label ?? "").toBe("");
  });

  it("A 的关系不泄漏给 B：只取 personKey 的入边和出边", async () => {
    const store = rtStore({
      listSoulPersons: async () => [rtPerson("p_A", "何晨"), rtPerson("p_B", "林夏"), rtPerson("p_C", "王五")],
      listSoulPersonRelations: async () => [
        rtRel({ relId: "r1", subjKey: "p_A", objKey: "p_B", pred: "信任" }),
        rtRel({ relId: "r2", subjKey: "p_B", objKey: "p_C", pred: "亏欠" }),
        rtRel({ relId: "r3", subjKey: "p_C", objKey: "p_A", pred: "合作" }),
      ],
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, personKey: "p_A", now: RT_NOW });
    const joined = s.relation.facts.join(NL);
    expect(joined).toContain("信任");
    expect(joined).toContain("合作");
    expect(joined).not.toContain("亏欠");
  });

  it("person 解析失败：person_unresolved warning，关系整段省略（fail-closed）", async () => {
    const store = rtStore({
      listSoulPersons: async () => [rtPerson("p_A", "何晨")],
      listSoulPersonRelations: async () => [rtRel({ subjKey: "p_A", objKey: "p_B", pred: "信任" })],
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, personKey: "p_B", now: RT_NOW });
    expect(s.warnings.some((w) => w.startsWith("person_unresolved"))).toBe(true);
    expect(s.relation.facts).toHaveLength(0);
  });

  it("due 24h 提醒：只提醒 24h 内到期的 active 目标；blocked 只写阻塞原因", async () => {
    const store = rtStore({
      listSoulGoals: async () => [
        rtGoal({ goal_id: "g1", title: "今天到期", due_at: "2026-11-12T12:00:00.000Z", status: "active" }),
        rtGoal({ goal_id: "g2", title: "两天后", due_at: "2026-11-14T12:00:00.000Z", status: "active" }),
        rtGoal({ goal_id: "g3", title: "被挡住", due_at: "2026-11-12T06:00:00.000Z", status: "blocked", blocked_reason: "等对方回话" }),
      ],
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    const joined = s.goals.lines.join(NL);
    expect(joined).toContain("今天到期");
    expect(joined).not.toContain("两天后");
    expect(joined).toContain("等对方回话");
    expect(joined).not.toContain("被挡住");
  });

  it("阻塞目标进处境行时是事实短语，不带「阻塞：」标签，也不进任何 flag", async () => {
    const store = rtStore({
      listSoulGoals: async () => [rtGoal({ status: "blocked", blocked_reason: "等确认", blocked_event_id: "ev-blocked" })],
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.dynamicText).toContain("等确认");
    expect(s.dynamicText).not.toContain("阻塞：");
    expect(s.evidenceIds).toContain("ev-blocked");
  });

  it("红线不进动态段：尾巴只交代处境，边界归卡面（ADR-0030 D2/D3）", async () => {
    const store = rtStore({
      listSoulGoals: async () => [rtGoal({ title: "改".repeat(600), due_at: "2026-11-12T12:00:00.000Z" })],
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW, redlines: ["不可逆动作先确认", "隐私不跨人披露"] });
    expect(s.goals.chars).toBeLessThanOrEqual(500);
    expect(s.dynamicText.length).toBeLessThanOrEqual(120);
    for (const r of ["不可逆动作先确认", "隐私不跨人披露"]) expect(s.dynamicText).not.toContain(r);
  });

  it("处境行只有一行：现在 + 在做/待办，待办压成事实短语", async () => {
    const persons = [rtPerson("p_A", "何晨"), rtPerson("p_B", "林夏")];
    const relations = [rtRel({ subjKey: "p_A", objKey: "p_B", pred: "信任" })];
    const store = rtStore({
      listSoulPersons: async () => [...persons, ...Array.from({ length: 30 }, (_, i) => rtPerson("p_" + i, "对象" + i + "号"))],
      listSoulPersonRelations: async () => relations,
      listSoulGoals: async () => [rtGoal({ goal_id: "g9", title: "交付评审", due_at: "2026-11-12T12:00:00.000Z" })],
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, personKey: "p_A", now: RT_NOW });
    expect(s.dynamicText.length).toBeLessThanOrEqual(120);
    const lines = s.dynamicText.split(NL);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.startsWith("现在：")).toBe(true);
    expect(s.dynamicText).toContain("交付评审");
    expect(s.relation.facts.length).toBeGreaterThan(0);
  });

  it("已逾期目标仍进处境行，但写成事实短语而不是标签", async () => {
    const store = rtStore({ listSoulGoals: async () => [rtGoal({ title: "上周就该交", due_at: "2026-11-01T00:00:00.000Z" })] });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.dynamicText).toContain("上周就该交");
    expect(s.dynamicText).not.toContain("已逾期：");
  });

  it("长期阻塞不永久注入：valid_to 过期的 blocked 行丢掉，带 blocked_event_id 才可追", async () => {
    const store = rtStore({
      listSoulGoals: async () => [
        rtGoal({ goal_id: "g-old", status: "blocked", blocked_reason: "等半年了", valid_to: "2026-11-01T00:00:00.000Z" }),
        rtGoal({ goal_id: "g-new", status: "blocked", blocked_reason: "等确认", blocked_event_id: "ev-blocked" }),
      ],
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.dynamicText).not.toContain("等半年了");
    expect(s.dynamicText).toContain("等确认");
    expect(s.evidenceIds).toContain("ev-blocked");
  });

  it("超长红线既不进尾巴，也不产生 redline 预算丢弃（红线不再经动态段）", async () => {
    const store = rtStore({});
    const longRedline = "红".repeat(600);
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW, redlines: [longRedline] });
    expect(s.dynamicText.length).toBeLessThanOrEqual(120);
    expect(s.dynamicText).not.toContain(longRedline);
    expect(s.warnings.some((w) => w.startsWith("budget_dropped:redline"))).toBe(false);
  });

  it("预算可由调用方收窄：放不下整段就交空串，并留一条丢弃凭据", async () => {
    const store = rtStore({ listSoulGoals: async () => [rtGoal({ title: "交付评审" })] });
    const wide = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW, personKey: "p_A" });
    const narrow = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW, personKey: "p_A", dynamicMaxChars: 0 });
    expect(wide.dynamicText.length).toBeLessThanOrEqual(120);
    expect(wide.dynamicText.startsWith("现在：")).toBe(true);
    expect(narrow.dynamicText).toBe("");
    expect(narrow.warnings).toContain("budget_dropped:dynamic:1/1");
  });

  it("超预算从尾部丢：先丢待办、再丢「在做」，时间恒在", async () => {
    const store = rtStore({
      readSoulMoodState: async () => rtMood({ label: "开心", valence: 0.6, updated_at: RT_NOW }),
      listSoulGoals: async () => [rtGoal({ title: "交付评审" })],
    });
    const wide = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(wide.dynamicText).toContain("交付评审");
    // ADR-0032 E3：心境数值不再进处境行（情绪只进 sections.emotion）。
    expect(wide.dynamicText).not.toContain("心里是亮的");
    const tight = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW, dynamicMaxChars: 10 });
    expect(tight.dynamicText.startsWith("现在：")).toBe(true);
    expect(tight.dynamicText).not.toContain("交付评审");
    expect(tight.warnings).toContain("budget_dropped:dynamic:1/1");
  });

  it("stateHash 认「现在」与读数：v/a 变了 hash 就换", async () => {
    const live = (label: string, valence: number, arousal = 0.4) => rtStore({
      readSoulMoodState: async () => rtMood({ label, valence, arousal, updated_at: RT_NOW }),
      readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, sampleCount: 5, updatedAt: RT_NOW }),
    });
    const a = await assembleTurnState({ store: live("开心", 0.6, 0.4), tenant: RT_TENANT, now: RT_NOW });
    const b = await assembleTurnState({ store: live("失望", -0.5, 0.2), tenant: RT_TENANT, now: RT_NOW });
    expect(a.stateHash).not.toBe(b.stateHash);
    expect(a.mood.arousal).toBeCloseTo(0.4, 6);
    expect(b.mood.arousal).toBeCloseTo(0.2, 6);
  });
});

/**
 * L5.5：被冷落之后主动找话。
 *
 * 现在唯一可观测的下游是处境行里那句「有一阵没听见他」——flag 已退场，
 * 这一句是事实（不等于指令），怎么开口仍由她自己定。
 * 四条缺一不可，下面每个反例各拆一条：任何一个放宽都会让「她每轮都在主动」。
 */
describe("L5.5：沉过又缓回来 + 他隔了一阵没说话 → 处境行交代事实", () => {
  const recoveredMood = (label = "平静") => rtStore({
    readSoulMoodState: async () => rtMood({ label, valence: 0.02, updated_at: RT_NOW }),
    readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, sampleCount: 5, updatedAt: RT_NOW }),
    listSoulPersonStates: async () => [{ person_key: "p_A", last_interaction_at: "2026-11-11T00:00:00.000Z" }],
    listSoulMoodEvents: async () => [
      { at: "2026-11-11T10:00:00.000Z", label: "失落", delta_valence: -0.5 },
      { at: "2026-11-11T09:00:00.000Z", label: "平静", delta_valence: 0.1 },
    ],
  });

  it("沉过又缓回来、且隔了 24h 没说话：处境行写「有一阵没听见他」", async () => {
    const s = await assembleTurnState({ store: recoveredMood(), tenant: RT_TENANT, now: RT_NOW });
    expect(s.dynamicText).toContain("有一阵没听见他");
    expect(s.dynamicText).not.toContain("不主动找话");
    expect(s.dynamicText).not.toContain("可以先开一句");
  });

  it("他刚说过话（不到 2h）：不算冷落，不给那句", async () => {
    const store = recoveredMood();
    const s = await assembleTurnState({
      store: { ...store, listSoulPersonStates: async () => [{ person_key: "p_A", last_interaction_at: "2026-11-11T23:00:00.000Z" }] },
      tenant: RT_TENANT,
      now: RT_NOW,
    });
    expect(s.dynamicText).not.toContain("有一阵没听见他");
  });

  it("被冷落就发生在半小时前：那一阵还没过去，不在疼的时候贴上去", async () => {
    const store = recoveredMood();
    const s = await assembleTurnState({
      store: { ...store, listSoulMoodEvents: async () => [{ at: "2026-11-11T23:30:00.000Z", label: "失落", delta_valence: -0.5 }] },
      tenant: RT_TENANT,
      now: RT_NOW,
    });
    expect(s.dynamicText).not.toContain("有一阵没听见他");
  });

  it("沉下去是 26h 前的事：出了 24h 窗口，不算这一阵被冷落", async () => {
    const store = recoveredMood();
    const s = await assembleTurnState({
      store: { ...store, listSoulMoodEvents: async () => [{ at: "2026-11-10T22:00:00.000Z", label: "失落", delta_valence: -0.5 }] },
      tenant: RT_TENANT,
      now: RT_NOW,
    });
    expect(s.dynamicText).not.toContain("有一阵没听见他");
  });

  it("没沉过（只有正向事件）：变好不是冷落，不给那句", async () => {
    const store = recoveredMood();
    const s = await assembleTurnState({
      store: { ...store, listSoulMoodEvents: async () => [{ at: "2026-11-11T09:00:00.000Z", label: "开心", delta_valence: 0.2 }] },
      tenant: RT_TENANT,
      now: RT_NOW,
    });
    expect(s.dynamicText).not.toContain("有一阵没听见他");
  });

  it("心境还没缓回来（仍在 -0.25 进入线以下）：不贴上去", async () => {
    const store = rtStore({
      readSoulMoodState: async () => rtMood({ label: "失落", valence: -0.4, updated_at: RT_NOW }),
      readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, sampleCount: 5, updatedAt: RT_NOW }),
      listSoulPersonStates: async () => [{ person_key: "p_A", last_interaction_at: "2026-11-11T00:00:00.000Z" }],
      listSoulMoodEvents: async () => [{ at: "2026-11-11T09:00:00.000Z", label: "失落", delta_valence: -0.1 }],
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.dynamicText).not.toContain("有一阵没听见他");
    expect(s.dynamicText).not.toContain("先收着");
  });

  it("一般红线只压表达、不压事由：那句事实照写", async () => {
    const s = await assembleTurnState({ store: recoveredMood(), tenant: RT_TENANT, now: RT_NOW, redlines: ["不动生产数据"] });
    expect(s.dynamicText).toContain("有一阵没听见他");
  });

  it("红线明说不许主动开口时，连事由一起压掉", async () => {
    const s = await assembleTurnState({ store: recoveredMood(), tenant: RT_TENANT, now: RT_NOW, redlines: ["别主动找话，等他先开口"] });
    expect(s.dynamicText).not.toContain("有一阵没听见他");
  });

  it("预算紧到放不下那句事实：记一条 budget_dropped:dynamic", async () => {
    const s = await assembleTurnState({ store: recoveredMood(), tenant: RT_TENANT, now: RT_NOW, dynamicMaxChars: 12 });
    expect(s.dynamicText).not.toContain("有一阵没听见他");
    expect(s.warnings).toContain("budget_dropped:dynamic:1/1");
  });
});
describe("在往哪儿使劲：方向句整行进、整行丢", () => {
  it("有位置时印在心境之后、未完的事之前", () => {
    const result = renderSoulTurnState({
      moodLine: "近期心境：比基线偏沉。",
      intentLine: "在往哪儿使劲：我想把门禁补完（11-02 你说过）",
      openLoops: ["把票关了"],
    });
    expect(result.text.split("\n")).toEqual([
      "近期心境：比基线偏沉。",
      "在往哪儿使劲：我想把门禁补完（11-02 你说过）",
      "未完的事：把票关了",
    ]);
  });

  it("放不下就整行丢：不留半句，也不挤掉心境与未完的事", () => {
    const intent = "在往哪儿使劲：" + "很长".repeat(20);
    const result = renderSoulTurnState({
      moodLine: "近期心境：比基线偏沉。",
      intentLine: intent,
      openLoops: ["把票关了"],
      // 额度只够心境 + 未完的事：方向句整行丢，不切半句。
      maxChars: 40,
    });
    expect(result.text).not.toContain("在往哪儿使劲");
    expect(result.text).toContain("近期心境");
    expect(result.text).toContain("未完的事");
  });

  it("空串表示这轮没有方向：整行不写，不占位", () => {
    const result = renderSoulTurnState({ moodLine: "近期心境：比基线偏沉。", intentLine: "", openLoops: [] });
    expect(result.text).toBe("近期心境：比基线偏沉。");
  });
});
