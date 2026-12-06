import { describe, expect, it } from "vitest";
import { renderSoulTurnState, assembleTurnState } from "../turn-state.js";
import { PERSONA_TURN_MAX_CHARS } from "../traits.js";
import type { SoulCalibrationOutcome, SoulCalibrationRow } from "../../store/soul-event-types.js";

/**
 * t26 / P4：每轮尾巴用 soul_calibration 写一句按域把握。
 * 预算 400 是硬的：校准句整条放不下就整条丢，不留半句。
 */

function cal(
  domain: string,
  predicted: number,
  outcome: SoulCalibrationOutcome,
  index: number,
): SoulCalibrationRow {
  return {
    id: `cal-${index}`,
    team_id: "team-1",
    user_id: "user-1",
    agent_id: "agent-1",
    domain,
    predicted_confidence: predicted,
    actual_outcome: outcome,
    event_id: `ev-${index}`,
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
    expect(result.text).toContain("没成 3 次");
    expect(result.text).toContain("报得比实际高约 0.80");
    expect(result.text).not.toContain("八成把握，3 次里成了");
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
    expect(result.text.startsWith(mood)).toBe(true);
  });

  it("超长正文才截断，截断留省略号；未完的事最多 3 条并单行化", () => {
    const result = renderSoulTurnState({
      moodLine: "沉".repeat(PERSONA_TURN_MAX_CHARS + 50),
      openLoops: ["  a \n b ", "", "c", "d", "e"],
    });
    expect(result.text.length).toBe(PERSONA_TURN_MAX_CHARS);
    expect(result.text.endsWith("…")).toBe(true);
    expect(result.openLoops).toEqual(["a b", "c", "d"]);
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
    expect(s.flags.goalReminder).toBe(true);
    const joined = s.goals.lines.join(NL);
    expect(joined).toContain("今天到期");
    expect(joined).not.toContain("两天后");
    expect(joined).toContain("等对方回话");
    expect(joined).not.toContain("被挡住");
  });

  it("flags 仲裁：事实与证据 > 关系修复，先问而不是先做；每个 flag 进 trace", async () => {
    const store = rtStore({
      readSoulMoodState: async () => rtMood({ valence: 0.9, updated_at: "2026-11-01T00:00:00.000Z" }),
      listSoulGoals: async () => [rtGoal({ status: "blocked", blocked_reason: "等确认" })],
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.flags.repairFirst).toBe(true);
    expect(s.flags.evidenceStrict).toBe(true);
    expect(s.flags.initiative).toBe("ask");
    expect(s.flagTrace.length).toBeGreaterThanOrEqual(7);
    const iFacts = s.flagTrace.findIndex((t) => t.includes("事实与证据"));
    const iRepair = s.flagTrace.findIndex((t) => t.includes("关系修复"));
    expect(iFacts).toBeGreaterThanOrEqual(0);
    expect(iRepair).toBeGreaterThan(iFacts);
  });

  it("红线不进动态段：尾巴只交代处境，边界归卡面（ADR-0030 D2/D3）", async () => {
    const store = rtStore({
      listSoulGoals: async () => [rtGoal({ title: "改".repeat(600), due_at: "2026-11-12T12:00:00.000Z" })],
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW, redlines: ["不可逆动作先确认", "隐私不跨人披露"] });
    expect(s.goals.chars).toBeLessThanOrEqual(500);
    expect(s.dynamicText.length).toBeLessThanOrEqual(120);
    // 红线每轮逐字复述等于把「怎么说」变成常量：方差被抹平，人味就没了。
    expect(s.dynamicText).not.toContain("不可逆动作先确认");
    expect(s.dynamicText).not.toContain("隐私不跨人披露");
  });

  it("状态读失败用基线并标 absent，不阻塞会话", async () => {
    const store = rtStore({
      readSoulMoodState: async () => { throw new Error("db locked"); },
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.warnings).toContain("absent");
    expect(s.mood.valence).toBe(0);
  });

  it("derived 回退也受 72h 约束：soul_state 过期就不装成现在", async () => {
    const store = rtStore({
      readSoulMoodState: async () => null,
      readSoulState: async () => ({ valence: -0.6, arousal: 0.8, baselineValence: 0, baselineArousal: 0.3, sampleCount: 9, updatedAt: "2026-11-01T00:00:00.000Z" }),
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.mood.derived).toBe(true);
    expect(s.mood.stale).toBe(true);
    expect(s.mood.valence).toBe(0);
    expect(s.mood.arousal).toBe(0.3);
  });

  it("stateHash 能区分「现在」：只换 working 焦点也要换 hash", async () => {
    const at = (focus: string) => rtStore({
      readSoulMoodState: async () => null,
      getSoulWorkingState: async () => ({ current_focus: focus, updated_at: RT_NOW }),
    });
    const a = await assembleTurnState({ store: at("接线"), tenant: RT_TENANT, now: RT_NOW });
    const b = await assembleTurnState({ store: at("写票"), tenant: RT_TENANT, now: RT_NOW });
    expect(a.dynamicText).not.toBe(b.dynamicText);
    expect(a.stateHash).not.toBe(b.stateHash);
  });

  it("P6：working 表没有焦点时，用 agent_life 的 doings 回落成「手头在弄的事」", async () => {
    const store = rtStore({
      getSoulWorkingState: async () => null,
      listSoulAgentLife: async () => [
        { field: "doings", statement: "这两天在把报表补丁一处一处对完" },
      ],
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    // 2026-11-27（m01467）：段落自带「在做：」前缀，所以句首那个「在」由装配层去掉，
    // 否则会印成「在做：在把报表补丁…」。时间状语（这两天）仍要剥掉。
    expect(s.dynamicText).toContain("在做：把报表补丁一处一处对完");
    expect(s.dynamicText).not.toContain("这两天");
    expect(s.dynamicText).not.toContain("在在");
    expect(s.dynamicText).not.toContain("在做：在");
  });

  it("P6：working 有焦点时 doings 不抢位；没有 doings 时也不拿 work 事件标题顶", async () => {
    const withFocus = rtStore({
      getSoulWorkingState: async () => ({ current_focus: "接线", updated_at: RT_NOW }),
      listSoulAgentLife: async () => [{ field: "doings", statement: "这两天在改卡面" }],
    });
    const a = await assembleTurnState({ store: withFocus, tenant: RT_TENANT, now: RT_NOW });
    expect(a.dynamicText).toContain("接线");
    expect(a.dynamicText).not.toContain("改卡面");

    // 生产实测 work 事件标题是「任务：<他原话前几个字>」，抄进尾巴等于把他的上一句还给他。
    const noDoings = rtStore({
      getSoulWorkingState: async () => null,
      listSoulAgentLife: async () => [{ field: "likes", statement: "白米饭配个热汤" }],
    });
    const b = await assembleTurnState({ store: noDoings, tenant: RT_TENANT, now: RT_NOW });
    expect(b.dynamicText).not.toContain("白米饭");
    expect(b.dynamicText.startsWith("现在：")).toBe(true);
  });

  it("处境行只有一行、前缀恒为「现在：」：关系再多也撑不爆预算", async () => {
    const relations = Array.from({ length: 30 }, (_, i) =>
      rtRel({ relId: "r" + i, subjKey: "p_A", objKey: "p_" + i, pred: "长期协作并互相信任", direction: "out" }));
    const persons = [rtPerson("p_A", "何晨")].concat(
      Array.from({ length: 30 }, (_, i) => rtPerson("p_" + i, "对象" + i + "号")));
    const store = rtStore({
      listSoulPersons: async () => persons,
      listSoulPersonRelations: async () => relations,
      listSoulGoals: async () => [rtGoal({ goal_id: "g9", title: "交付评审", due_at: "2026-11-12T12:00:00.000Z" })],
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, personKey: "p_A", now: RT_NOW });
    expect(s.dynamicText.length).toBeLessThanOrEqual(120);
    const lines = s.dynamicText.split(NL);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.startsWith("现在：")).toBe(true);
    expect(s.dynamicText.endsWith("…")).toBe(false);
    // 待办压成事实短语，不再带「目标：」这类标签前缀。
    expect(s.dynamicText).toContain("交付评审");
    expect(s.flags.goalReminder).toBe(true);
    expect(s.relation.facts.length).toBeGreaterThan(0);
  });

  it("仲裁可执行：有红线时 tone 不 warm、disclosure 收敛为 guarded", async () => {
    const store = rtStore({ readSoulMoodState: async () => rtMood({ valence: 0.9, updated_at: "2026-11-11T23:00:00.000Z" }) });
    const calm = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(calm.flags.tone).toBe("warm");
    const guarded = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW, redlines: ["不动生产数据"] });
    expect(guarded.flags.tone).toBe("neutral");
    expect(guarded.flags.disclosure).toBe("guarded");
  });

  it("已逾期目标仍进处境行，但写成事实短语而不是标签", async () => {
    const store = rtStore({ listSoulGoals: async () => [rtGoal({ title: "上周就该交", due_at: "2026-11-01T00:00:00.000Z" })] });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.flags.goalReminder).toBe(true);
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
    expect(s.dynamicText).not.toContain("阻塞：");
    expect(s.evidenceIds).toContain("ev-blocked");
  });

  it("超长红线既不进尾巴也不触发预算丢弃（红线不再经动态段）", async () => {
    const store = rtStore({});
    const longRedline = "红".repeat(600);
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW, redlines: [longRedline] });
    expect(s.dynamicText.length).toBeLessThanOrEqual(120);
    expect(s.dynamicText).not.toContain(longRedline);
    expect(s.warnings.some((w) => w.startsWith("budget_dropped:redline"))).toBe(false);
    expect(s.flags.tone).toBe("neutral");
    expect(s.flags.disclosure).toBe("guarded");
  });

  it("预算可由调用方收窄：放不下整段就交空串，并留一条丢弃凭据", async () => {
    const store = rtStore({
      listSoulGoals: async () => [rtGoal({ title: "交付评审" })],
    });
    const wide = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW, personKey: "p_A" });
    const narrow = await assembleTurnState({
      store,
      tenant: RT_TENANT,
      now: RT_NOW,
      personKey: "p_A",
      dynamicMaxChars: 0,
    });
    expect(wide.dynamicText.length).toBeLessThanOrEqual(120);
    expect(wide.dynamicText.startsWith("现在：")).toBe(true);
    // 连「现在：早上八点」都放不下：给空串，不交半句。
    expect(narrow.dynamicText).toBe("");
    expect(narrow.warnings).toContain("budget_dropped:dynamic:1/1");
    expect(narrow.warnings.some((w) => w.startsWith("budget_dropped:") && w.includes("/"))).toBe(true);
  });

  it("超预算从尾部丢：先丢待办、再丢「在做」，时间恒在", async () => {
    const store = rtStore({
      readSoulMoodState: async () => rtMood({ label: "开心", valence: 0.6, updated_at: RT_NOW }),
      listSoulGoals: async () => [rtGoal({ title: "交付评审" })],
    });
    const wide = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(wide.dynamicText).toContain("交付评审");
    // ADR-0032 E3：心境词已从处境行退场（情绪只进 sections.emotion），
    // 所以这一轮里能进文本的只剩待办与事实块——心情不再参与预算竞争。
    expect(wide.dynamicText).not.toContain("心里是亮的");
    // 只够放时间：待办在尾部，先被丢；丢弃计数分子不超分母。
    const tight = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW, dynamicMaxChars: 10 });
    expect(tight.dynamicText.startsWith("现在：")).toBe(true);
    expect(tight.dynamicText).not.toContain("交付评审");
    expect(tight.warnings).toContain("budget_dropped:dynamic:1/1");
    for (const w of tight.warnings) {
      const m = /^budget_dropped:([a-z]+):(\d+)\/(\d+)$/.exec(w);
      if (m) expect(Number(m[2])).toBeLessThanOrEqual(Number(m[3]));
    }
  });
});

describe("tone 只做 flag，不写进注入文本（ADR-0030 D3：尾巴只交代处境）", () => {
  const dyn = (s: { dynamicText: string }): string => s.dynamicText;

  it("dv 偏正：flags.tone=warm，但尾巴里不再出现「语气：」这种指令", async () => {
    const store = rtStore({
      readSoulState: async () => ({ valence: 0.9, arousal: 0.5, baselineValence: 0.3, baselineArousal: 0.3, sampleCount: 6, updatedAt: RT_NOW }),
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.flags.tone).toBe("warm");
    // P5：动态段只交代「现在」，不再给「怎么说」——每一轮都被告知该怎么演，正是 AI 味的来源。
    expect(dyn(s)).not.toContain("语气：");
    expect(dyn(s)).not.toContain("放松");
  });

  it("dv 偏负：flags.tone=terse，尾巴同样不写指令", async () => {
    const store = rtStore({
      readSoulState: async () => ({ valence: -0.6, arousal: 0.5, baselineValence: 0, baselineArousal: 0.3, sampleCount: 6, updatedAt: RT_NOW }),
      // 同样必须清掉默认 mood（rtMood 默认 +0.8），否则这一轮读的是 mood 行不是 soul_state。
      readSoulMoodState: async () => null,
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.flags.tone).toBe("terse");
    expect(dyn(s)).not.toContain("语气：");
    expect(dyn(s)).not.toContain("短句");
  });

  it("dv 在阈值内：flags.tone=neutral，尾巴只留处境", async () => {
    // 必须显式清掉 mood 行：rtMood() 默认 valence 0.8、24h 衰减后 dv≈+0.5，
    // 留着它这条用例测的就不是「中性」，而是又一遍 warm。
    const store = rtStore({
      readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, sampleCount: 5, updatedAt: RT_NOW }),
      readSoulMoodState: async () => null,
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.flags.tone).toBe("neutral");
    expect(dyn(s)).toContain("现在：");
    expect(dyn(s)).not.toContain("语气：");
  });

  it("A2r3：关系修复与证据门同时在场时，flags 仍是 repairFirst / evidenceStrict / ask", async () => {
    // 生产实测 dsh-plugin/src 对 flags grep 命中 0，插件只消费 dynamicText；
    // 但这不代表 flag 可以乱写——接口层与诊断都读它们，口径错了排查就会指错方向。
    const store = rtStore({
      listSoulGoals: async () => [rtGoal({ status: "blocked", blocked_reason: "等确认" })],
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.flags.repairFirst).toBe(true);
    expect(s.flags.evidenceStrict).toBe(true);
    expect(s.flags.initiative).toBe("ask");
    expect(s.flagTrace).toContain("flag repairFirst=true");
  });

  it("有红线时 tone 被压成 neutral、disclosure 收敛为 guarded（flag 与 trace 同一口径）", async () => {
    const store = rtStore({
      readSoulState: async () => ({ valence: 0.9, arousal: 0.5, baselineValence: 0.3, baselineArousal: 0.3, sampleCount: 6, updatedAt: RT_NOW }),
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW, redlines: ["不动生产数据"] });
    expect(s.flags.tone).toBe("neutral");
    expect(s.flags.disclosure).toBe("guarded");
    expect(dyn(s)).not.toContain("语气：");
  });
});


describe("mood label 与衰减偏离同源（判据2 / A2-攻击A3 后半）", () => {
  it("落库 label 中性词但衰减后已偏沉：label 必须跟着偏离走，不能仍写「平静」", async () => {
    const store = rtStore({
      readSoulState: async () => ({ valence: 0.3, arousal: 0.3, baselineValence: 0.49, baselineArousal: 0.45, sampleCount: 204, updatedAt: RT_NOW }),
      // 生产现场：soul_mood_state.label="平静"、valence 0.2999、baseline 0.4912 → dv=-0.191
      readSoulMoodState: async () => rtMood({ label: "平静", valence: 0.2999, half_life_hours: 48, updated_at: RT_NOW }),
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.mood.valence - 0.49).toBeCloseTo(-0.1901, 3);
    expect(s.mood.label).toBe("略沉");
    expect(s.mood.label).not.toBe("平静");
  });

  it("落库 label 与偏离同向时保留原名（不把信息量抹平成档位词）", async () => {
    const store = rtStore({
      readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, sampleCount: 5, updatedAt: RT_NOW }),
      readSoulMoodState: async () => rtMood({ label: "不安", valence: -0.3, half_life_hours: 36, updated_at: RT_NOW }),
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.mood.label).toBe("不安");
  });

  it("落库 label 与偏离反向时用派生档位（陈旧 appraisal 名不得覆盖现状）", async () => {
    const store = rtStore({
      readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, sampleCount: 5, updatedAt: RT_NOW }),
      readSoulMoodState: async () => rtMood({ label: "沮丧", valence: 0.4, half_life_hours: 36, updated_at: RT_NOW }),
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.mood.label).toBe("偏暖");
  });

  it("词表外的 label 与偏离反向时也必须用派生档（释然 + 偏沉 → 沉向档位）", async () => {
    const store = rtStore({
      readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, sampleCount: 5, updatedAt: RT_NOW }),
      readSoulMoodState: async () => rtMood({ label: "释然", valence: -0.2, half_life_hours: 36, updated_at: RT_NOW }),
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.mood.label).toBe("略沉");
  });

  it("同向的复数与挫败组合也保留原名（挫败 + 偏沉 → 挫败）", async () => {
    const store = rtStore({
      readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, sampleCount: 5, updatedAt: RT_NOW }),
      readSoulMoodState: async () => rtMood({ label: "挫败", valence: -0.3, half_life_hours: 36, updated_at: RT_NOW }),
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.mood.label).toBe("挫败");
  });

  it("挫败 + 已回升到偏暖 → 用派生档，不保留反向旧名", async () => {
    const store = rtStore({
      readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, sampleCount: 5, updatedAt: RT_NOW }),
      readSoulMoodState: async () => rtMood({ label: "挫败", valence: 0.3, half_life_hours: 36, updated_at: RT_NOW }),
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.mood.label).toBe("偏暖");
  });

  it("收敛回基线 / 已过期：label 为「平静」，与中性底色一致", async () => {
    const near = await assembleTurnState({
      store: rtStore({ readSoulMoodState: async () => rtMood({ label: "焦虑", valence: 0.02, half_life_hours: 1, updated_at: "2026-11-11T23:30:00.000Z" }) }),
      tenant: RT_TENANT,
      now: RT_NOW,
    });
    expect(near.mood.label).toBe("平静");
    const staleOne = await assembleTurnState({
      store: rtStore({ readSoulMoodState: async () => rtMood({ label: "焦虑", valence: 0.9, updated_at: "2026-11-01T00:00:00.000Z" }) }),
      tenant: RT_TENANT,
      now: RT_NOW,
    });
    expect(staleOne.mood.stale).toBe(true);
    expect(staleOne.mood.label).toBe("平静");
  });
});



/**
 * L5.5（2026-11-24）：被冷落之后主动找话。
 *
 * 判据原文（spec :78）：「24h 内出现 ≥1 次主动找话（initiative=act 且非工具性内容）」。
 * 这里锁的是 Core 侧唯一能给出的证据：这一轮被标成 reconnect，并且那句「可以先开一句」
 * 真的落进了 dynamicText（插件只消费 dynamicText，flag 不进 prompt）。
 * 三个条件缺一不可，所以下面几条反例各拆一个条件——任何一个条件放宽都会让「她每轮都在主动」。
 */
describe("L5.5：沉过又缓回来 + 他隔了一阵没说话 → 这一轮可以主动开口", () => {
  /** 24h 内落过一条 withdraw 类标签（失落），现在心境已回到基线附近。 */
  const recoveredMood = (label = "平静") => rtStore({
    readSoulMoodState: async () => rtMood({ label, valence: 0.02, updated_at: RT_NOW }),
    readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, sampleCount: 5, updatedAt: RT_NOW }),
    listSoulPersonStates: async () => [{ person_key: "p_A", last_interaction_at: "2026-11-11T00:00:00.000Z" }],
    listSoulMoodEvents: async () => [
      { at: "2026-11-11T10:00:00.000Z", label: "失落", delta_valence: -0.5 },
      { at: "2026-11-11T09:00:00.000Z", label: "平静", delta_valence: 0.1 },
    ],
  });

  it("沉过又缓回来、且隔了 24h 没说话：reconnect=true、initiative=act、动态段给出开场句", async () => {
    const s = await assembleTurnState({ store: recoveredMood(), tenant: RT_TENANT, now: RT_NOW });
    expect(s.flags.reconnect).toBe(true);
    expect(s.flags.initiative).toBe("act");
    // ADR-0030 D3：reconnect 是事实不是指令，只写「有一阵没听见他」，怎么开口由她自己定。
    expect(s.dynamicText).toContain("有一阵没听见他");
    expect(s.dynamicText).not.toContain("不主动找话");
    expect(s.dynamicText).not.toContain("可以先开一句");
    expect(s.flagTrace.some((line) => line.startsWith("flag reconnect=true"))).toBe(true);
  });

  it("他刚说过话（不到 2h）：不算冷落，不给开场句", async () => {
    const store = recoveredMood();
    const s = await assembleTurnState({
      store: { ...store, listSoulPersonStates: async () => [{ person_key: "p_A", last_interaction_at: "2026-11-11T23:00:00.000Z" }] },
      tenant: RT_TENANT,
      now: RT_NOW,
    });
    expect(s.flags.reconnect).toBe(false);
    expect(s.dynamicText).not.toContain("有一阵没听见他");
  });

  it("被冷落就发生在半小时前：那一阵还没过去，不在疼的时候贴上去", async () => {
    const store = recoveredMood();
    const s = await assembleTurnState({
      store: { ...store, listSoulMoodEvents: async () => [{ at: "2026-11-11T23:30:00.000Z", label: "失落", delta_valence: -0.5 }] },
      tenant: RT_TENANT,
      now: RT_NOW,
    });
    expect(s.flags.reconnect).toBe(false);
    expect(s.dynamicText).not.toContain("有一阵没听见他");
  });

  it("沉下去是 26h 前的事：出了 24h 窗口，不算这一阵被冷落", async () => {
    const store = recoveredMood();
    const s = await assembleTurnState({
      store: { ...store, listSoulMoodEvents: async () => [{ at: "2026-11-10T22:00:00.000Z", label: "失落", delta_valence: -0.5 }] },
      tenant: RT_TENANT,
      now: RT_NOW,
    });
    expect(s.flags.reconnect).toBe(false);
    expect(s.dynamicText).not.toContain("有一阵没听见他");
  });

  it("没沉过（只有正向事件）：变好不是冷落，不给开场句", async () => {
    const store = recoveredMood();
    const s = await assembleTurnState({
      store: { ...store, listSoulMoodEvents: async () => [{ at: "2026-11-11T09:00:00.000Z", label: "开心", delta_valence: 0.2 }] },
      tenant: RT_TENANT,
      now: RT_NOW,
    });
    expect(s.flags.reconnect).toBe(false);
    expect(s.dynamicText).not.toContain("有一阵没听见他");
  });

  it("心境还没缓回来（仍在 withdraw 线以下）：不主动，继续先收着", async () => {
    const store = rtStore({
      readSoulMoodState: async () => rtMood({ label: "失落", valence: -0.4, updated_at: RT_NOW }),
      readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, sampleCount: 5, updatedAt: RT_NOW }),
      listSoulPersonStates: async () => [{ person_key: "p_A", last_interaction_at: "2026-11-11T00:00:00.000Z" }],
      listSoulMoodEvents: async () => [{ at: "2026-11-11T09:00:00.000Z", label: "失落", delta_valence: -0.1 }],
      listSoulPersons: async () => [rtPerson("p_A", "老何")],
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.flags.reconnect).toBe(false);
    // 沉到 withdraw 线以下：这一轮不主动开口（行为由 flags 承载）。
    expect(s.flags.initiative).toBe("withdraw");
    // ADR-0032 E3：心境词不再进处境行，情绪由 sections.emotion 单独交代。
    expect(s.dynamicText).not.toContain("有点沉");
    expect(s.dynamicText).not.toContain("先收着");
  });

  // L5.5（2026-11-24 05:40）：这条原本断言「有红线就 reconnect=false」，是把事实层关进了表达层。
  // 红线管的是怎么说（tone / disclosure / 行为句），reconnect 管的是这一轮有没有事由；
  // 生产 agent 六条红线恒在，旧口径让这条判据在线上永远取不到样本（实测三条时间条件全满足仍 false）。
  it("红线只压表达、不压事由：一般红线仍 reconnect=true 且那句事实照写", async () => {
    const s = await assembleTurnState({
      store: recoveredMood(),
      tenant: RT_TENANT,
      now: RT_NOW,
      redlines: ["不动生产数据"],
    });
    expect(s.flags.reconnect).toBe(true);
    expect(s.dynamicText).toContain("有一阵没听见他");
    // 表达层仍被红线压住：语气不下沉为暖、披露收敛。
    expect(s.flags.tone).toBe("neutral");
    expect(s.flags.disclosure).toBe("guarded");
  });

  it("红线明说不许主动开口时，连事由一起压掉", async () => {
    const s = await assembleTurnState({
      store: recoveredMood(),
      tenant: RT_TENANT,
      now: RT_NOW,
      redlines: ["别主动找话，等他先开口"],
    });
    expect(s.flags.reconnect).toBe(false);
    expect(s.dynamicText).not.toContain("有一阵没听见他");
  });

  it("预算紧到放不下那句事实：flag 仍为 true，但记一条 budget_dropped:dynamic", async () => {
    const s = await assembleTurnState({ store: recoveredMood(), tenant: RT_TENANT, now: RT_NOW, dynamicMaxChars: 12 });
    expect(s.flags.reconnect).toBe(true);
    expect(s.dynamicText).not.toContain("有一阵没听见他");
    expect(s.warnings).toContain("budget_dropped:dynamic:1/1");
  });

});

/**
 * P5（2026-11-24 / ADR-0030 D4）：心境只给出「心情词 + 句式形状」，不再给四句行为模板。
 *
 * 旧版 LINE_BY_STANCE 是四句常量（嘴硬 / 话说短 / 主动说一件小事 / 可以拒绝），
 * 每一轮都把这四句之一塞进 prompt，于是 109 条真实回复里有 106 条正好两段、
 * 开口字集中在「诶/嗯/那」、带问句只有 3 条 —— 那是照着规格演，不是此刻的心情。
 * 现在只交两件事：一句像人会说出口的心情词，和由连续量算出的句式形状（几句、松不松）。
 */
describe("P5 + ADR-0032 E3：心境只进 flags，不写进处境行", () => {
  const liveMood = (label: string, valence: number, arousal = 0.4) => rtStore({
    readSoulMoodState: async () => rtMood({ label, valence, arousal, updated_at: RT_NOW }),
    readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, sampleCount: 5, updatedAt: RT_NOW }),
  });

  it("失望：initiative 变 withdraw、tone 转 terse，但尾巴不写心情也不写动作指令", async () => {
    const s = await assembleTurnState({ store: liveMood("失望", -0.4), tenant: RT_TENANT, now: RT_NOW });
    expect(s.flags.initiative).toBe("withdraw");
    expect(s.flags.tone).toBe("terse");
    // ADR-0032 E3：这一轮的心情由 sections.emotion 交代（带时刻与读数），
    // 处境行只说「现在在做什么」，两处各说一件事。
    expect(s.dynamicText).not.toContain("有点沉");
    expect(s.dynamicText).not.toContain("先收着");
    expect(s.dynamicText).not.toContain("心里压着事");
  });

  it("同一份沉、热度不同：读数照实记下，但不再被翻成两种心情词", async () => {
    const cold = await assembleTurnState({ store: liveMood("失望", -0.5, 0.2), tenant: RT_TENANT, now: RT_NOW });
    const hot = await assembleTurnState({ store: liveMood("失望", -0.5, 0.9), tenant: RT_TENANT, now: RT_NOW });
    // 连续量仍在（arousal 不同，stateHash 因此不同），只是不再由代码挑词：
    // 挑词这件事归模型自己读读数（ADR-0032 E3/E5）。
    expect(cold.mood.arousal).toBeCloseTo(0.2, 6);
    expect(hot.mood.arousal).toBeCloseTo(0.9, 6);
    expect(cold.stateHash).not.toBe(hot.stateHash);
    expect(cold.dynamicText).not.toContain("心里很沉");
    expect(hot.dynamicText).not.toContain("心里堵得慌");
  });

  it("害羞：仍是嘴硬否认（initiative=act, tone=warm），但尾巴不写「嘴硬」", async () => {
    const s = await assembleTurnState({ store: liveMood("害羞", -0.3), tenant: RT_TENANT, now: RT_NOW });
    expect(s.flags.initiative).toBe("act");
    // tone 读的是偏离（害羞这一轮 dv=-0.3），不是姿态表；说不说得暖由数值定，不由标签定。
    expect(s.flags.tone).toBe("terse");
    expect(s.dynamicText).not.toContain("嘴硬");
  });

  it("开心：initiative=act、tone=warm，且尾巴不写心情词也不写行为模板", async () => {
    const s = await assembleTurnState({ store: liveMood("开心", 0.6, 0.4), tenant: RT_TENANT, now: RT_NOW });
    expect(s.flags.initiative).toBe("act");
    expect(s.flags.tone).toBe("warm");
    expect(s.dynamicText).not.toContain("心里是亮的");
    expect(s.dynamicText).not.toContain("主动说一件刚发生的小事");
  });

  it("关系修复在场时不收回：那两种情形本来就该先说清楚", async () => {
    const store = rtStore({
      readSoulMoodState: async () => rtMood({ label: "失望", valence: -0.4, updated_at: RT_NOW }),
      readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, sampleCount: 5, updatedAt: RT_NOW }),
      listSoulGoals: async () => [rtGoal({ status: "blocked", blocked_reason: "等确认" })],
    });
    const s = await assembleTurnState({ store, tenant: RT_TENANT, now: RT_NOW });
    expect(s.flags.initiative).toBe("ask");
  });

  it("中性心境不往 prompt 里塞心情词（没味道就别说有味道）", async () => {
    const s = await assembleTurnState({ store: liveMood("平静", 0.02), tenant: RT_TENANT, now: RT_NOW });
    expect(s.flags.initiative).toBe("act");
    expect(s.dynamicText).not.toContain("有点沉");
    expect(s.dynamicText).not.toContain("心里是亮的");
    expect(s.dynamicText).not.toContain("嘴硬");
  });

  it("stateHash 认「现在」：读数变了 hash 就换（否则「注入了什么」不可追）", async () => {
    const a = await assembleTurnState({ store: liveMood("开心", 0.6, 0.4), tenant: RT_TENANT, now: RT_NOW });
    const b = await assembleTurnState({ store: liveMood("失望", -0.5, 0.2), tenant: RT_TENANT, now: RT_NOW });
    // 文本可能字字相同（处境行只说事），但 hash 覆盖 v/a 与 flags，
    // 审计仍能区分「这一轮注入了哪一版状态」。
    expect(a.stateHash).not.toBe(b.stateHash);
  });
})
;
