import { describe, expect, it } from "vitest";
import {
  RECUR_LINE_MAX_CHARS,
  RECUR_MAX_LINES,
  recurrenceLines,
  renderRecurrenceLine,
  selectRecurrences,
} from "../recurrence.js";
import type { RecurrenceEpisodeLike } from "../recurrence.js";

const NOW = "2026-12-08T02:00:00.000Z";
const DAY = 86_400_000;

/** 本地 08:00 的时刻，日期好算（02:00Z + 8h = 10:00 本地）。 */
function daysAgo(n: number): string {
  return new Date(Date.parse(NOW) - n * DAY).toISOString();
}

function ep(partial: Partial<RecurrenceEpisodeLike> & { at: string }): RecurrenceEpisodeLike {
  return { kind: "work", object: "召回精度", ...partial };
}

describe("重复：同一件事第 N 回了（ADR-0049）", () => {
  it("三次同 object 同 kind：数出次数与三个日期", () => {
    const eps = [ep({ at: daysAgo(30) }), ep({ at: daysAgo(10) }), ep({ at: daysAgo(2) })];
    const rows = selectRecurrences(eps, { now: NOW });
    expect(rows).toHaveLength(1);
    expect(rows[0].count).toBe(3);
    const line = recurrenceLines(eps, { now: NOW })[0];
    expect(line.startsWith("- 「召回精度」这次是第 3 回：")).toBe(true);
    expect(line.match(/\d\d-\d\d/g) ?? []).toHaveLength(3);
  });

  it("两次不算重复：不足以形成预期", () => {
    expect(selectRecurrences([ep({ at: daysAgo(9) }), ep({ at: daysAgo(1) })], { now: NOW })).toEqual([]);
  });

  it("窗口外的旧账不数：超 90 天的那次不参与", () => {
    const eps = [ep({ at: daysAgo(120) }), ep({ at: daysAgo(10) }), ep({ at: daysAgo(2) })];
    expect(selectRecurrences(eps, { now: NOW })).toEqual([]);
  });

  it("未来时刻不算：还没发生的事谈不上重复", () => {
    const eps = [ep({ at: daysAgo(10) }), ep({ at: daysAgo(2) }), ep({ at: new Date(Date.parse(NOW) + DAY).toISOString() })];
    expect(selectRecurrences(eps, { now: NOW })).toEqual([]);
  });

  it("object 空的跳过：没有对象就没有「同一件事」", () => {
    const eps = [ep({ at: daysAgo(10), object: "" }), ep({ at: daysAgo(5), object: "  " }), ep({ at: daysAgo(1), object: "" })];
    expect(selectRecurrences(eps, { now: NOW })).toEqual([]);
  });

  it("同 object 不同 kind 不合并：闲聊里的同一句话不是同一件事", () => {
    const eps = [
      ep({ at: daysAgo(10), kind: "work" }),
      ep({ at: daysAgo(6), kind: "chat" }),
      ep({ at: daysAgo(2), kind: "chat" }),
    ];
    expect(selectRecurrences(eps, { now: NOW })).toEqual([]);
  });

  it("次数多的排前面；同次数看最近一次；再同看 object", () => {
    const eps = [
      ep({ at: daysAgo(30), object: "旧话题" }),
      ep({ at: daysAgo(9), object: "旧话题" }),
      ep({ at: daysAgo(1), object: "旧话题" }),
      ep({ at: daysAgo(5), object: "新话题" }),
      ep({ at: daysAgo(4), object: "新话题" }),
      ep({ at: daysAgo(3), object: "新话题" }),
      ep({ at: daysAgo(2), object: "新话题" }),
    ];
    expect(selectRecurrences(eps, { now: NOW, limit: 5 }).map((r) => r.object)).toEqual(["新话题", "旧话题"]);
  });

  it("一次最多一条：重复不是清单", () => {
    const eps: RecurrenceEpisodeLike[] = [];
    for (const obj of ["甲", "乙", "丙"]) for (const d of [12, 6, 1]) eps.push(ep({ at: daysAgo(d), object: obj }));
    expect(selectRecurrences(eps, { now: NOW })).toHaveLength(RECUR_MAX_LINES);
  });

  it("超过六次只留头两个与末三个，行不超宽", () => {
    const eps = [20, 18, 16, 14, 12, 10, 8, 6].map((d) => ep({ at: daysAgo(d) }));
    const line = recurrenceLines(eps, { now: NOW })[0];
    expect(line.includes("…")).toBe(true);
    expect(line.length).toBeLessThanOrEqual(RECUR_LINE_MAX_CHARS);
  });

  it("长 object 截断，行仍可读", () => {
    const line = renderRecurrenceLine({
      object: "把".repeat(80),
      kind: "work",
      count: 3,
      ats: [daysAgo(10), daysAgo(5), daysAgo(1)],
      lastAt: daysAgo(1),
    });
    expect(line.length).toBeLessThanOrEqual(RECUR_LINE_MAX_CHARS);
    expect(line.includes("…")).toBe(true);
  });

  it("不写判词：只有次数与日期", () => {
    const line = recurrenceLines([ep({ at: daysAgo(10) }), ep({ at: daysAgo(5) }), ep({ at: daysAgo(1) })], { now: NOW })[0];
    for (const word of ["总是", "屡教不改", "又犯", "必须", "赶紧", "你应该", "老毛病"]) {
      expect(line.includes(word)).toBe(false);
    }
  });

  it("now 不可解析就没有重复；同一输入两次逐字相同", () => {
    const eps = [ep({ at: daysAgo(10) }), ep({ at: daysAgo(5) }), ep({ at: daysAgo(1) })];
    expect(recurrenceLines(eps, { now: "not-a-time" })).toEqual([]);
    expect(recurrenceLines(eps, { now: NOW })).toEqual(recurrenceLines(eps, { now: NOW }));
  });
});
