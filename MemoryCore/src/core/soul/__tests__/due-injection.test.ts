/**
 * ADR-0043 到期期待 + ADR-0039 C2 重述行：注入面缺的两件事，各有一台可机检的机。
 *
 * 三条断言口径：
 *  - 到期行只给数据与时点（`- MM-DD 到期：<逐字 title>`），不出现「已逾期/失信」这类判词；
 *  - 未来时刻不提前念；desire 不参与（due_at 恒 null）；
 *  - 重述章必须有 >=2 条真证据映射才渲染（C2），一条证据就是不出现。
 */
import { describe, expect, it } from "vitest";
import { assembleSoulTurn, collectNarrativeEvidence, dueOpenLoopLines } from "../card-service.js";
import { narrativeInjectionLines } from "../narrative.js";
import type { SoulGoalRow, SoulNarrativeRow } from "../../store/soul-event-types.js";

const TENANT = { teamId: "t1", userId: "u1", agentId: "a1" };
const NOW = "2026-12-20T09:00:00.000Z";

function goal(partial: Partial<SoulGoalRow> & { goal_id: string; title: string }): SoulGoalRow {
  return {
    team_id: "t1",
    user_id: "u1",
    agent_id: "a1",
    owner: "self",
    kind: "plan",
    why: "",
    status: "active",
    priority: 0.5,
    progress: 0,
    due_at: null,
    parent_goal_id: null,
    source_event_id: null,
    success_criteria: "",
    blocked_reason: "",
    abandon_reason: "",
    valid_from: "2026-12-01T00:00:00.000Z",
    valid_to: null,
    confidence: 0.5,
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z",
    ...partial,
  };
}

function retro(partial: Partial<SoulNarrativeRow> = {}): SoulNarrativeRow {
  return {
    chapter_id: "narr-retro",
    team_id: "t1",
    user_id: "u1",
    agent_id: "a1",
    period_start: "2026-11-30T00:00:00.000Z",
    period_end: "2026-12-07T00:00:00.000Z",
    title: "那一周：先给结论",
    summary: "12-01 你把答复截断了，我改成先说结论再展开。",
    turning_points_json: "[]",
    lessons_json: "[]",
    version: 1,
    hash: "h1",
    supersedes_id: "narr-week",
    status: "active",
    created_at: "2026-12-15T00:00:00.000Z",
    salience: 0.8,
    access_count: 0,
    last_accessed_at: null,
    updated_at: null,
    revision_kind: "retrospective_revision",
    retro_of_chapter_id: "narr-week",
    evidence_window_start: "2026-12-01T00:00:00.000Z",
    evidence_window_end: "2026-12-05T00:00:00.000Z",
    consolidate_key: "consol:t1:x",
    ...partial,
  };
}

describe("到期的事进注入面（ADR-0043）", () => {
  it("过期的 plan 念成「- MM-DD 到期：<逐字 title>」，不带判词", () => {
    const lines = dueOpenLoopLines([goal({ goal_id: "g1", title: "答复先给结论", due_at: "2026-12-18T23:59:59.999Z" })], NOW);
    expect(lines).toEqual(["- 12-18 到期：答复先给结论"]);
    expect(lines.join("")).not.toMatch(/逾期|违约|失信|过期/u);
  });

  it("还没到点：不提前念", () => {
    expect(dueOpenLoopLines([goal({ goal_id: "g1", title: "答复先给结论", due_at: "2026-12-25T00:00:00.000Z" })], NOW)).toEqual([]);
  });

  it("desire 与不可解析时刻都不参与", () => {
    expect(dueOpenLoopLines([goal({ goal_id: "g1", title: "我想学做面", kind: "desire", due_at: "2026-12-01T00:00:00.000Z" })], NOW)).toEqual([]);
    expect(dueOpenLoopLines([goal({ goal_id: "g2", title: "答复先给结论", due_at: "不是时刻" })], NOW)).toEqual([]);
    expect(dueOpenLoopLines([goal({ goal_id: "g3", title: "答复先给结论" })], "")).toEqual([]);
  });

  it("最多两条：到期的事也不占满整条尾巴", () => {
    const rows = [1, 2, 3, 4].map((n) => goal({ goal_id: "g" + n, title: "第" + n + "件事", due_at: "2026-12-1" + n + "T00:00:00.000Z" }));
    expect(dueOpenLoopLines(rows, NOW)).toHaveLength(2);
  });
});

describe("重述章的证据映射（ADR-0039 C2）", () => {
  const storeWithEvidence = (ids: string[]) => ({
    listSoulNarrativeEvidence: async () => ids.map((event_id) => ({ chapter_id: "narr-retro", event_id })),
  });

  it("两条证据：映射建起来，重述行渲染得出", async () => {
    const rows = [retro()];
    const map = await collectNarrativeEvidence(storeWithEvidence(["ev-1", "ev-2"]) as never, TENANT, rows);
    expect(map.get("narr-retro")).toEqual(["ev-1", "ev-2"]);
    const lines = narrativeInjectionLines(rows, { now: NOW, evidenceIdsByChapter: map });
    expect(lines).toHaveLength(1);
    expect(lines[0].text).toContain("重述，据 2 条");
  });

  it("只有一条证据：不渲染（复述不是重述）", async () => {
    const rows = [retro()];
    const map = await collectNarrativeEvidence(storeWithEvidence(["ev-1"]) as never, TENANT, rows);
    expect(narrativeInjectionLines(rows, { now: NOW, evidenceIdsByChapter: map })).toHaveLength(0);
  });

  it("周章不需要映射：不给 map 也照常渲染", async () => {
    const weekly = retro({ chapter_id: "narr-week", revision_kind: "weekly", title: "那一周", summary: "12-01 先给结论" });
    const map = await collectNarrativeEvidence(storeWithEvidence(["ev-1", "ev-2"]) as never, TENANT, [weekly]);
    expect(map.size).toBe(0);
    expect(narrativeInjectionLines([weekly], { now: NOW })).toHaveLength(1);
  });
});

describe("尾巴接线：到期行真的进 /v3/soul/turn 文本", () => {
  it("库里有到期的 plan 时，turn 文本含到期行；没有时不含", async () => {
    const dueRow = goal({ goal_id: "g1", title: "答复先给结论", due_at: "2026-12-18T23:59:59.999Z" });
    let rows: SoulGoalRow[] = [dueRow];
    const store = {
      listSoulPromises: async () => [],
      listSoulGoals: async () => rows,
    };
    const seen = await assembleSoulTurn({ store: store as never, tenant: TENANT, now: NOW });
    expect(seen.text).toContain("- 12-18 到期：答复先给结论");

    rows = [];
    const empty = await assembleSoulTurn({ store: store as never, tenant: TENANT, now: NOW });
    expect(empty.text).not.toContain("到期：");
  });
});