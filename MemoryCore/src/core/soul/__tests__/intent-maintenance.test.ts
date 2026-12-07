/**
 * ADR-0041：desire 层的状态机（派生 / 关闭 / 注入）。
 *
 * 断言全部打返回值，不打内部变量：判据要能在实现换写法后依然有效。
 */
import { describe, expect, it } from "vitest";
import {
  INTENT_INJECT_MAX_LINES,
  INTENT_LINE_MAX_CHARS,
  INTENT_SECTION_MAX_CHARS,
  INTENT_SECTION_TITLE,
  INTENT_STRENGTH_HALF_LIFE_DAYS,
  closeDesires,
  deriveDesires,
  intentExpired,
  intentStamp,
  intentStrength,
  intentTurnLine,
  pickIntentLines,
  renderIntentSection,
} from "../intent-maintenance.js";
import type { SoulEpisode } from "../types.js";
import type { SoulGoalRow } from "../../store/soul-event-types.js";

const NOW = "2026-12-07T12:00:00.000Z";

function ep(over: Partial<SoulEpisode> & { episodeId: string; at: string }): SoulEpisode {
  return {
    day: over.at.slice(0, 10),
    kind: "work",
    title: "t",
    object: "",
    participants: [],
    userStance: "",
    agentStance: "",
    cost: "",
    outcome: "",
    valence: 0,
    arousal: 0,
    intensity: 0,
    evidenceIds: [],
    sessionId: "s1",
    quote: null,
    affectSource: "none",
    persons: [],
    ...over,
  };
}

function goalRow(over: Partial<SoulGoalRow> & { goal_id: string; title: string }): SoulGoalRow {
  return {
    team_id: "t1",
    user_id: "u1",
    agent_id: "a1",
    owner: "user",
    kind: "desire",
    why: "",
    status: "active",
    priority: 0.45,
    progress: 0,
    due_at: null,
    parent_goal_id: null,
    source_event_id: null,
    success_criteria: "",
    blocked_reason: "",
    abandon_reason: "",
    valid_from: NOW,
    valid_to: null,
    confidence: 0.5,
    created_at: NOW,
    updated_at: NOW,
    ...over,
  };
}

describe("deriveDesires：八条判据各挡一类", () => {
  const cases: Array<[string, string]> = [
    ["I1 没有第一人称", "下周把门禁补上"],
    ["I2 宾语是第二人称", "我想让你把门禁补上"],
    ["I3 没有将来指向词", "门禁已经补上了"],
    ["I4 带承诺词", "我保证把门禁补上"],
    ["I5 带计划词", "我打算第一步先看日志，然后再补门禁"],
    ["I6 带撤回词", "我不想再补这个门禁了"],
    ["I7 疑问句", "我是不是该把门禁补上？"],
    ["I6b 撤回的常见说法（不想再…了）", "我不想再补这个门禁了"],
  ];
  for (const [name, text] of cases) {
    it(name, () => {
      const got = deriveDesires([ep({ episodeId: "e1", at: NOW, userStance: text })]);
      expect(got).toHaveLength(0);
    });
  }

  it("I8 判据全过时产一条，owner=user（出自他的原话）", () => {
    const got = deriveDesires([ep({ episodeId: "e1", at: "2026-12-05T09:00:00.000Z", userStance: "我想把门禁这块补完" })]);
    expect(got).toHaveLength(1);
    expect(got[0]?.goal.kind).toBe("desire");
    expect(got[0]?.goal.owner).toBe("user");
    expect(got[0]?.goal.title).toBe("我想把门禁这块补完");
    expect(got[0]?.episodeId).toBe("e1");
  });

  it("出自 agentStance 的归 owner=self", () => {
    const got = deriveDesires([ep({ episodeId: "e1", at: NOW, agentStance: "我打算把导出这块做扎实" })]);
    expect(got).toHaveLength(1);
    expect(got[0]?.goal.owner).toBe("self");
  });

  it("同一句说两遍只产一条，且取最早那次", () => {
    const got = deriveDesires([
      ep({ episodeId: "e2", at: "2026-12-06T09:00:00.000Z", userStance: "我想把门禁补完" }),
      ep({ episodeId: "e1", at: "2026-12-01T09:00:00.000Z", userStance: "我想把门禁补完。" }),
    ]);
    expect(got).toHaveLength(1);
    expect(got[0]?.episodeId).toBe("e1");
  });

  it("幂等：同一批事件跑两次，goal_id 逐字相同", () => {
    const episodes = [ep({ episodeId: "e1", at: NOW, userStance: "我想把门禁补完" })];
    expect(deriveDesires(episodes)[0]?.goal.goal_id).toBe(deriveDesires(episodes)[0]?.goal.goal_id);
  });
});

describe("强度与年龄", () => {
  it("21 天减半（半衰期就是 21 天）", () => {
    const at = "2026-11-16T12:00:00.000Z";
    expect(intentStrength(at, NOW)).toBeCloseTo(0.5, 6);
    expect(INTENT_STRENGTH_HALF_LIFE_DAYS).toBe(21);
  });

  it("超 60 天算过期；整 60 天不算", () => {
    expect(intentExpired("2026-10-07T12:00:00.000Z", NOW)).toBe(true);
    expect(intentExpired("2026-10-08T13:00:00.000Z", NOW)).toBe(false);
  });

  it("时刻不可解析 → 强度 0、算过期（算不出来就不说）", () => {
    expect(intentStrength("nope", NOW)).toBe(0);
    expect(intentExpired("", NOW)).toBe(true);
    expect(intentStamp("nope")).toBe("");
  });
});

describe("pickIntentLines：门的取舍", () => {
  it("强度低于 0.35 不注入（就在门外的那个点）", () => {
    // 2^(-35/21)=0.3153：刚掉到门下。
    const at = "2026-11-02T12:00:00.000Z";
    const got = pickIntentLines([goalRow({ goal_id: "g1", title: "我想把门禁补完", updated_at: at })], { now: NOW });
    expect(intentStrength(at, NOW)).toBeLessThan(0.35);
    expect(got).toEqual([]);
  });

  it("按强度降序取前两条，行带逐字标题与日期", () => {
    const got = pickIntentLines(
      [
        goalRow({ goal_id: "g1", title: "我想把老日志清一遍", updated_at: "2026-11-20T12:00:00.000Z" }),
        goalRow({ goal_id: "g2", title: "我想把门禁补完", updated_at: "2026-12-05T12:00:00.000Z" }),
        goalRow({ goal_id: "g3", title: "我想把导出做扎实", updated_at: "2026-12-01T12:00:00.000Z" }),
      ],
      { now: NOW },
    );
    expect(got).toHaveLength(INTENT_INJECT_MAX_LINES);
    expect(got[0]).toBe("- 我想把门禁补完（12-05 你说过）");
    expect(got[1]).toBe("- 我想把导出做扎实（12-01 你说过）");
  });

  it("非 desire 或已关闭的行不进注入面", () => {
    const got = pickIntentLines(
      [
        goalRow({ goal_id: "g1", title: "我想把门禁补完", kind: "commitment" }),
        goalRow({ goal_id: "g2", title: "我想把导出做扎实", status: "abandoned" }),
      ],
      { now: NOW },
    );
    expect(got).toEqual([]);
  });

  it("超 76 字的整行丢，不切半句", () => {
    const long = "我想" + "把门禁这块补完之后顺手把日志和导出都过一遍".repeat(6);
    expect(("- " + long + "（12-07 你说过）").length).toBeGreaterThan(INTENT_LINE_MAX_CHARS);
    const got = pickIntentLines([goalRow({ goal_id: "g1", title: long })], { now: NOW });
    expect(got).toEqual([]);
  });
});

describe("renderIntentSection：整节要么有行要么不写", () => {
  it("没有行返回空串（不写空标题、不写暂无）", () => {
    expect(renderIntentSection([])).toBe("");
    expect(renderIntentSection(["", ""])).toBe("");
  });

  it("有行时标题 + 逐字行", () => {
    const text = renderIntentSection(["- 我想把门禁补完（12-05 你说过）"]);
    expect(text.startsWith(INTENT_SECTION_TITLE)).toBe(true);
    expect(text).toContain("- 我想把门禁补完（12-05 你说过）");
  });

  it("总长超 160 字从尾部整行丢，标题永远在", () => {
    const line = "- " + "把门禁这块补完并且把日志过一遍".repeat(3) + "（12-05 你说过）";
    const text = renderIntentSection([line, line, line]);
    expect(text.length).toBeLessThanOrEqual(INTENT_SECTION_MAX_CHARS);
    expect(text.startsWith(INTENT_SECTION_TITLE)).toBe(true);
    expect(text.split("\n").filter((l) => l.startsWith("- ")).length).toBeLessThan(3);
  });
});

describe("closeDesires：三条结局里只有两条由这里判", () => {
  it("之后有人撤回（同一件事）→ abandoned", () => {
    const got = closeDesires({
      rows: [goalRow({ goal_id: "g1", title: "我想把门禁补完", updated_at: "2026-12-01T12:00:00.000Z" })],
      episodes: [ep({ episodeId: "e9", at: "2026-12-05T12:00:00.000Z", userStance: "算了，门禁这个不做了" })],
    });
    expect(got).toEqual([{ goalId: "g1", outcome: "abandoned", reason: "retracted" }]);
  });

  it("撤回发生在提出之前 → 不动（那时说的是别的事）", () => {
    const got = closeDesires({
      rows: [goalRow({ goal_id: "g1", title: "我想把门禁补完", updated_at: "2026-12-05T12:00:00.000Z" })],
      episodes: [ep({ episodeId: "e9", at: "2026-12-01T12:00:00.000Z", userStance: "算了，门禁这个不做了" })],
    });
    expect(got).toEqual([]);
  });

  it("撤回与这条方向无共同词 → 不动（不是同一件事）", () => {
    const got = closeDesires({
      rows: [goalRow({ goal_id: "g1", title: "我想把门禁补完", updated_at: "2026-12-01T12:00:00.000Z" })],
      episodes: [ep({ episodeId: "e9", at: "2026-12-05T12:00:00.000Z", userStance: "算了，导出那个不做了" })],
    });
    expect(got).toEqual([]);
  });

  it("同一句已在承诺层记账 → done（升格，不再重复说）", () => {
    const got = closeDesires({
      rows: [
        goalRow({ goal_id: "g1", title: "我想把门禁补完" }),
        goalRow({ goal_id: "g2", title: "我想把门禁补完。", kind: "commitment" }),
      ],
      episodes: [],
    });
    expect(got).toEqual([{ goalId: "g1", outcome: "done", reason: "promoted" }]);
  });

  it("已关闭的 desire 不再判（幂等：重复跑不会重复关）", () => {
    const got = closeDesires({
      rows: [goalRow({ goal_id: "g1", title: "我想把门禁补完", status: "abandoned" })],
      episodes: [ep({ episodeId: "e9", at: "2026-12-05T12:00:00.000Z", userStance: "算了，门禁不做了" })],
    });
    expect(got).toEqual([]);
  });
});
describe("intentTurnLine：每轮尾巴只印最强的那一条方向", () => {
  it("有通过门禁的方向就印成一行，带逐字标题与「你说过」的时刻", () => {
    const line = intentTurnLine(
      [goalRow({ goal_id: "g1", title: "我想学做面", updated_at: "2026-12-01T12:00:00.000Z" })],
      { now: NOW },
    );
    expect(line).toBe("在往哪儿使劲：我想学做面（12-01 你说过）");
  });

  it("全部过期就返回空串（整行不写，不写占位）", () => {
    const line = intentTurnLine(
      [goalRow({ goal_id: "g1", title: "我想学做面", updated_at: "2026-09-01T12:00:00.000Z" })],
      { now: NOW },
    );
    expect(line).toBe("");
  });

  it("多条时取最强那条：最近说过的压过更早的", () => {
    const line = intentTurnLine(
      [
        goalRow({ goal_id: "g1", title: "我想学做面", updated_at: "2026-09-20T12:00:00.000Z" }),
        goalRow({ goal_id: "g2", title: "我想把门禁补完", updated_at: "2026-12-05T12:00:00.000Z" }),
      ],
      { now: NOW },
    );
    expect(line).toBe("在往哪儿使劲：我想把门禁补完（12-05 你说过）");
  });

  it("单行超 76 字整行丢（不切半句）", () => {
    const line = intentTurnLine(
      [goalRow({ goal_id: "g1", title: "我".repeat(80), updated_at: "2026-12-05T12:00:00.000Z" })],
      { now: NOW },
    );
    expect(line).toBe("");
  });
});
