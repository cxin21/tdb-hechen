/**
 * ADR-0040 对方模型：纯函数层。
 *
 * 这里守两条线：
 *  - 计数是事实：窗口内 4 次就是 4，不许被衰减成 3.x 次（变异负控 ② 打的就是这条）；
 *  - 渲染是闸门：数字 / 时刻 / 逐字引文缺一就不出这一行（变异负控 ① 打的是这条）。
 */
import { describe, expect, it } from "vitest";
import {
  META_MAX_CHARS,
  META_MAX_ROWS,
  META_WINDOW_DAYS,
  deriveMetaPerception,
  metaEvidenceIndependent,
  metaPerceptionRowLine,
  metaStamp,
  parseMetaPerceptionModel,
  renderMetaPerceptionLines,
  serializeMetaPerception,
  type MetaPerceptionRow,
} from "../meta-perception.js";
import type { SoulEpisode, SoulEpisodeKind } from "../types.js";

const HE = "p_he";
const NOW = "2026-12-07T12:00:00.000Z";

function ep(over: Partial<SoulEpisode> & { at: string }): SoulEpisode {
  return {
    episodeId: "ep-" + over.at,
    day: over.at.slice(0, 10),
    kind: "work" as SoulEpisodeKind,
    title: "t",
    object: "",
    participants: ["何晨", "assistant"],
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
    persons: [HE],
    ...over,
  };
}

function userQuote(text: string): SoulEpisode["quote"] {
  return { text, role: "user", recordId: "r-" + text.length };
}

/** 三天、四类可归类提及（+1 条不可归类）：跨度 15 天 < 21，因此要求 3 个独立日才判独立。 */
function weeklyEpisodes(): SoulEpisode[] {
  return [
    ep({ at: "2026-11-20T09:00:00.000Z", object: "门禁", quote: userQuote("先说结论，再展开") }),
    ep({ at: "2026-11-28T09:00:00.000Z", object: "门禁", quote: userQuote("把门禁先跑一遍") }),
    ep({ at: "2026-12-05T09:30:00.000Z", object: "门禁", quote: userQuote("这个门禁要拦住") }),
    ep({ at: "2026-12-05T10:00:00.000Z", object: "排期", quote: userQuote("排期往后挪两天") }),
    ep({ at: "2026-12-05T11:00:00.000Z", object: "", quote: null }),
  ];
}

describe("deriveMetaPerception：三组可数事实", () => {
  it("expects_role：分母是可归类条数，计数不衰减（3/4，不是 2.7/4）", () => {
    const model = deriveMetaPerception({ personKey: HE, episodes: weeklyEpisodes(), now: NOW });
    const row = model.rows.find((r) => r.kind === "expects_role")!;
    expect(row.label).toBe("门禁");
    expect(row.count).toBe(3);
    expect(row.total).toBe(4);
    expect(row.at).toBe("2026-12-05T09:30:00.000Z");
    expect(row.quote).toBe("这个门禁要拦住");
    // 整数：窗口内计数就是事实，衰减出来的 2.7 在这里就出不去。
    expect(Number.isInteger(row.count)).toBe(true);
  });

  it("investment：窗口内出场 5 次，最近时刻取最近一条带引文的（praise 也算来了）", () => {
    const withPraise = [
      ...weeklyEpisodes(),
      ep({ at: "2026-12-06T08:00:00.000Z", kind: "praise", object: "", quote: userQuote("这次做得对") }),
    ];
    const model = deriveMetaPerception({ personKey: HE, episodes: withPraise, now: NOW });
    const row = model.rows.find((r) => r.kind === "investment")!;
    expect(row.count).toBe(6);
    expect(row.total).toBe(6);
    expect(row.at).toBe("2026-12-06T08:00:00.000Z");
    expect(row.quote).toBe("这次做得对");
  });

  it("tolerance：只数纠正/抱怨，praise 不进这个分母", () => {
    const episodes = [
      ep({ at: "2026-11-20T09:00:00.000Z", kind: "correction", object: "门禁", userStance: "是我搞错，验收顺序反了", quote: userQuote("是我搞错，验收顺序反了") }),
      ep({ at: "2026-11-26T09:00:00.000Z", kind: "complaint", object: "排期", userStance: "这个排期根本排不出来", quote: userQuote("这个排期根本排不出来") }),
      ep({ at: "2026-12-05T09:00:00.000Z", kind: "praise", object: "", userStance: "这次做得对", quote: userQuote("这次做得对") }),
    ];
    const model = deriveMetaPerception({ personKey: HE, episodes, now: NOW });
    const row = model.rows.find((r) => r.kind === "tolerance")!;
    expect(row.total).toBe(2);
    expect(row.count).toBe(1);
    expect(row.label).toBe("是我搞错");
  });

  it("tolerance：resignation 在场时整行软抑制（记 suppressed，不出行）", () => {
    const episodes = [
      ep({ at: "2026-11-20T09:00:00.000Z", kind: "correction", object: "门禁", userStance: "是我搞错", quote: userQuote("是我搞错") }),
      ep({ at: "2026-11-28T09:00:00.000Z", kind: "resignation", object: "", quote: userQuote("算了，随便吧") }),
      ep({ at: "2026-12-05T09:00:00.000Z", kind: "correction", object: "排期", userStance: "是我搞错，顺序反了", quote: userQuote("是我搞错，顺序反了") }),
    ];
    const model = deriveMetaPerception({ personKey: HE, episodes, now: NOW });
    expect(model.rows.some((r) => r.kind === "tolerance")).toBe(false);
    expect(model.suppressed).toContain("tolerance");
  });

  it("只认 user 侧引文：assistant 说过的原话不能当成「他说过」", () => {
    const episodes = [
      ep({ at: "2026-11-20T09:00:00.000Z", object: "门禁", quote: { text: "我建议先给结论", role: "assistant", recordId: "r1" } }),
      ep({ at: "2026-11-28T09:00:00.000Z", object: "门禁", quote: { text: "先给结论更省时间", role: "assistant", recordId: "r2" } }),
      ep({ at: "2026-12-05T09:00:00.000Z", object: "门禁", quote: userQuote("这个门禁要拦住") }),
    ];
    const model = deriveMetaPerception({ personKey: HE, episodes, now: NOW });
    const row = model.rows.find((r) => r.kind === "expects_role")!;
    expect(row.count).toBe(1);
    expect(row.total).toBe(1);
    expect(row.quote).toBe("这个门禁要拦住");
  });
});

describe("窗口与独立性", () => {
  it("窗口外的提及不计入（42 天前的那三条不算）", () => {
    const episodes = [
      ...weeklyEpisodes(),
      ep({ at: "2026-10-01T09:00:00.000Z", object: "门禁", quote: userQuote("十月那次也算门禁") }),
      ep({ at: "2026-10-02T09:00:00.000Z", object: "门禁", quote: userQuote("十月第二次") }),
      ep({ at: "2026-10-03T09:00:00.000Z", object: "门禁", quote: userQuote("十月第三次") }),
    ];
    const model = deriveMetaPerception({ personKey: HE, episodes, now: NOW });
    const row = model.rows.find((r) => r.kind === "expects_role")!;
    expect(row.count).toBe(3);
    expect(row.total).toBe(4);
    expect(model.windowStart).toBe(new Date(Date.parse(NOW) - META_WINDOW_DAYS * 86_400_000).toISOString());
  });

  it("只覆盖一天 → 判不独立 → rows 空（不是「还不了解他」，是整块没有）", () => {
    const episodes = [
      ep({ at: "2026-12-05T09:00:00.000Z", object: "门禁", quote: userQuote("这个门禁要拦住") }),
      ep({ at: "2026-12-05T10:00:00.000Z", object: "门禁", quote: userQuote("门禁再跑一遍") }),
    ];
    const model = deriveMetaPerception({ personKey: HE, episodes, now: NOW });
    expect(model.rows).toEqual([]);
    expect(renderMetaPerceptionLines(model)).toEqual([]);
  });

  it("同一半天里连说两句也不叫独立（要求 3 个独立日）", () => {
    expect(metaEvidenceIndependent(["2026-12-05T09:00:00.000Z", "2026-12-05T15:00:00.000Z"])).toBe(false);
    expect(
      metaEvidenceIndependent(["2026-11-20T09:00:00.000Z", "2026-11-28T09:00:00.000Z", "2026-12-05T09:00:00.000Z"]),
    ).toBe(true);
    // 跨度超过半衰期（21 天）时两天就够：那不是「一口气说了一串」。
    expect(metaEvidenceIndependent(["2026-10-30T09:00:00.000Z", "2026-11-30T09:00:00.000Z"])).toBe(true);
  });
});

describe("渲染：三要素缺一不渲染", () => {
  const baseRow: MetaPerceptionRow = {
    kind: "expects_role",
    label: "门禁",
    count: 3,
    total: 4,
    at: "2026-12-05T09:30:00.000Z",
    quote: "这个门禁要拦住",
  };

  it("齐了才出整行", () => {
    expect(metaPerceptionRowLine(baseRow)).toBe("他 4 次里 3 次为「门禁」（最近 12-05 09:30「这个门禁要拦住」）");
    expect(metaStamp(baseRow.at)).toBe("12-05 09:30");
  });

  it("缺数字（非整数 / 0 / count>total）→ 空串", () => {
    expect(metaPerceptionRowLine({ ...baseRow, count: 2.7 })).toBe("");
    expect(metaPerceptionRowLine({ ...baseRow, count: 0 })).toBe("");
    expect(metaPerceptionRowLine({ ...baseRow, count: 5, total: 4 })).toBe("");
  });

  it("缺时刻 → 空串；缺逐字引文 → 空串；缺可归类标签 → 空串", () => {
    expect(metaPerceptionRowLine({ ...baseRow, at: "" })).toBe("");
    expect(metaPerceptionRowLine({ ...baseRow, at: "不是时间" })).toBe("");
    expect(metaPerceptionRowLine({ ...baseRow, quote: "   " })).toBe("");
    expect(metaPerceptionRowLine({ ...baseRow, label: "" })).toBe("");
  });

  it("最多 3 行、合计不超过 220 字", () => {
    const many = [
      baseRow,
      { ...baseRow, kind: "tolerance" as const, label: "是我搞错", count: 1, total: 2 },
      { ...baseRow, kind: "investment" as const, label: "", count: 5, total: 5 },
      { ...baseRow, kind: "expects_role" as const, label: "排期", count: 1, total: 4 },
    ];
    const lines = renderMetaPerceptionLines({ windowStart: "", windowEnd: NOW, rows: many, updatedAt: NOW });
    expect(lines).toHaveLength(META_MAX_ROWS);
    expect(lines.join("\n").length).toBeLessThanOrEqual(META_MAX_CHARS);
    expect(lines[0]).toContain("他 4 次里 3 次为「门禁」");
  });

  it("坏 JSON / 空对象 / 老行 → 空数组（读侧不抛错、也不占位）", () => {
    expect(renderMetaPerceptionLines("{}")).toEqual([]);
    expect(renderMetaPerceptionLines("not json")).toEqual([]);
    expect(renderMetaPerceptionLines(null)).toEqual([]);
    expect(parseMetaPerceptionModel("{}")).toBeNull();
  });
});

describe("写回语义：重算不追加、逐字节幂等", () => {
  it("同一批事件 + 同一个 now → 序列化逐字节相同", () => {
    const a = serializeMetaPerception(deriveMetaPerception({ personKey: HE, episodes: weeklyEpisodes(), now: NOW }));
    const b = serializeMetaPerception(deriveMetaPerception({ personKey: HE, episodes: weeklyEpisodes(), now: NOW }));
    expect(a).toBe(b);
  });

  it("多来一条就重算（4 次），不是在上一次的 3 次上再加（不是 7 次）", () => {
    const first = deriveMetaPerception({ personKey: HE, episodes: weeklyEpisodes(), now: NOW });
    const more = [...weeklyEpisodes(), ep({ at: "2026-12-06T09:00:00.000Z", object: "门禁", quote: userQuote("门禁再拦一次") })];
    const second = deriveMetaPerception({ personKey: HE, episodes: more, now: NOW });
    const row = second.rows.find((r) => r.kind === "expects_role")!;
    expect(row.count).toBe(4);
    expect(row.count).not.toBe(7);
    expect(row.total).toBe(5);
    expect(parseMetaPerceptionModel(serializeMetaPerception(second))).toEqual(second);
    expect(first.rows.find((r) => r.kind === "expects_role")!.count).toBe(3);
  });

  it("不是这个人的事件（0 人或 2 人）一律不计", () => {
    const episodes = [
      ep({ at: "2026-11-20T09:00:00.000Z", object: "门禁", quote: userQuote("两个人都在场") , persons: [HE, "p_zhou"] }),
      ep({ at: "2026-12-05T09:00:00.000Z", object: "门禁", quote: userQuote("没人在场"), persons: [] }),
    ];
    const model = deriveMetaPerception({ personKey: HE, episodes, now: NOW });
    expect(model.rows).toEqual([]);
  });
});
