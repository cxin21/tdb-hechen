import { describe, expect, it } from "vitest";
import {
  DUE_SOON_LINE_MAX_CHARS,
  DUE_SOON_MAX_LINES,
  dueSoonLeadText,
  dueSoonLines,
  renderDueSoonLine,
  selectDueSoon,
} from "../due-soon.js";
import type { DueSoonGoalRow } from "../due-soon.js";

/** 本地时区口径：02:00Z 就是 10:00 +08:00，加 6 小时正好是当天的 16:00，便于断言。 */
const NOW = "2026-12-08T02:00:00.000Z";
const HOUR = 3_600_000;

function iso(offsetMs: number): string {
  return new Date(Date.parse(NOW) + offsetMs).toISOString();
}

function goal(partial: Partial<DueSoonGoalRow> & { goal_id: string }): DueSoonGoalRow {
  return { title: "把答复结构改成先给结论", due_at: iso(6 * HOUR), status: "active", ...partial };
}

describe("提前提醒：快到点的事先说一句（ADR-0048）", () => {
  it("窗口内的一条：给出剩余时间、标题与到期时点", () => {
    const lines = dueSoonLines([goal({ goal_id: "g1" })], { now: NOW });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe("- 还有 6 小时：把答复结构改成先给结论（12-08 16:00 到期）");
  });

  it("已经到期的行不在这里念（那是 ADR-0043 的到期行）", () => {
    const lines = dueSoonLines([goal({ goal_id: "g1", due_at: iso(-1 * HOUR) })], { now: NOW });
    expect(lines).toEqual([]);
  });

  it("窗口外的不念：30 小时后不叫提醒", () => {
    expect(selectDueSoon([goal({ goal_id: "g1", due_at: iso(30 * HOUR) })], { now: NOW })).toEqual([]);
    expect(selectDueSoon([goal({ goal_id: "g1", due_at: iso(24 * HOUR) })], { now: NOW })).toHaveLength(1);
  });

  it("due_at 不可解析整行丢：没有时间就没有提醒", () => {
    expect(selectDueSoon([goal({ goal_id: "g1", due_at: "明天下午" })], { now: NOW })).toEqual([]);
    expect(selectDueSoon([goal({ goal_id: "g1", due_at: null })], { now: NOW })).toEqual([]);
  });

  it("已收口的不念，还没做完的（blocked）照样念", () => {
    expect(selectDueSoon([goal({ goal_id: "g1", status: "done" })], { now: NOW })).toEqual([]);
    expect(selectDueSoon([goal({ goal_id: "g1", status: "abandoned" })], { now: NOW })).toEqual([]);
    expect(selectDueSoon([goal({ goal_id: "g1", status: "blocked" })], { now: NOW })).toHaveLength(1);
  });

  it("先到期的在前，同刻按 goal_id 稳定排序", () => {
    const rows = [
      goal({ goal_id: "g-b", due_at: iso(8 * HOUR) }),
      goal({ goal_id: "g-a", due_at: iso(3 * HOUR) }),
      goal({ goal_id: "g-c", due_at: iso(8 * HOUR) }),
    ];
    expect(selectDueSoon(rows, { now: NOW, limit: 5 }).map((r) => r.goalId)).toEqual(["g-a", "g-b", "g-c"]);
  });

  it("一次最多两条：提醒不是清单", () => {
    const rows = [1, 2, 3, 4].map((n) => goal({ goal_id: "g" + n, due_at: iso(n * HOUR) }));
    expect(selectDueSoon(rows, { now: NOW })).toHaveLength(DUE_SOON_MAX_LINES);
  });

  it("不到一小时说「还有不到 1 小时」，不四舍五入成 0", () => {
    expect(dueSoonLeadText(20 * 60_000)).toBe("还有不到 1 小时");
    expect(dueSoonLeadText(1 * HOUR)).toBe("还有不到 1 小时");
    expect(dueSoonLeadText(1 * HOUR + 1)).toBe("还有 2 小时");
  });

  it("长标题截断，单行不超过上限", () => {
    const long = "把".repeat(200);
    const line = renderDueSoonLine(selectDueSoon([goal({ goal_id: "g1", title: long })], { now: NOW })[0]);
    expect(line.length).toBeLessThanOrEqual(DUE_SOON_LINE_MAX_CHARS);
    expect(line.endsWith("（12-08 16:00 到期）")).toBe(true);
  });

  it("不写判词：只给时间与标题", () => {
    const line = dueSoonLines([goal({ goal_id: "g1" })], { now: NOW })[0];
    for (const word of ["逾期", "已过期", "违约", "失信", "必须", "赶紧", "你应该"]) {
      expect(line.includes(word)).toBe(false);
    }
  });

  it("now 不可解析就没有提醒；同一输入两次逐字相同", () => {
    expect(dueSoonLines([goal({ goal_id: "g1" })], { now: "not-a-time" })).toEqual([]);
    const rows = [goal({ goal_id: "g1" })];
    expect(dueSoonLines(rows, { now: NOW })).toEqual(dueSoonLines(rows, { now: NOW }));
  });
});
