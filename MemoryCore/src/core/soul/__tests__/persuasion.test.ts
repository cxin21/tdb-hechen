import { describe, expect, it } from "vitest";
import {
  PERSUASION_ACCEPT_MARKERS,
  PERSUASION_OBJECTION_MARKERS,
  persuasionLines,
  renderPersuasionLine,
  selectPersuasion,
} from "../persuasion.js";

const NOW = "2026-12-08T08:00:00.000Z";

function ep(at: string, object: string, userStance: string, agentStance: string): any {
  return { episodeId: object + "@" + at, at, object, userStance, agentStance, agentStanceFull: agentStance };
}

describe("被说服：反对 → 接受的跨侧配对", () => {
  it("同一件事上他先反对、她后来接受，给出一行两条原话", () => {
    const rows = selectPersuasion(
      [
        ep("2026-11-20T02:00:00.000Z", "注入预算", "不行，这么改会炸", ""),
        ep("2026-11-22T05:30:00.000Z", "注入预算", "", "你说得对，按你说的压到两百字"),
      ],
      { now: NOW },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].object).toBe("注入预算");
    expect(rows[0].objectionQuote).toBe("不行，这么改会炸");
    expect(rows[0].acceptQuote).toBe("你说得对，按你说的压到两百字");
  });

  it("接受在前、反对在后不算（因果方向反了）", () => {
    const rows = selectPersuasion(
      [
        ep("2026-11-20T02:00:00.000Z", "注入预算", "", "你说得对"),
        ep("2026-11-22T05:30:00.000Z", "注入预算", "不行，这么改会炸", ""),
      ],
      { now: NOW },
    );
    expect(rows).toHaveLength(0);
  });

  it("只有反对没有接受，不触发", () => {
    const rows = selectPersuasion([ep("2026-11-20T02:00:00.000Z", "注入预算", "不行", "")], { now: NOW });
    expect(rows).toHaveLength(0);
  });

  it("接受词不在闭集里（只说「嗯」「好」）不算被说服", () => {
    const rows = selectPersuasion(
      [
        ep("2026-11-20T02:00:00.000Z", "注入预算", "不行", ""),
        ep("2026-11-22T05:30:00.000Z", "注入预算", "", "嗯，好吧"),
      ],
      { now: NOW },
    );
    expect(rows).toHaveLength(0);
  });

  it("反对词不在闭集里（只是陈述顾虑）不算对方反对", () => {
    const rows = selectPersuasion(
      [
        ep("2026-11-20T02:00:00.000Z", "注入预算", "我有点担心这个量", ""),
        ep("2026-11-22T05:30:00.000Z", "注入预算", "", "你说得对"),
      ],
      { now: NOW },
    );
    expect(rows).toHaveLength(0);
  });

  it("不同 object 不配对（逐字相等才算同一件事）", () => {
    const rows = selectPersuasion(
      [
        ep("2026-11-20T02:00:00.000Z", "注入预算", "不行", ""),
        ep("2026-11-22T05:30:00.000Z", "注入召回", "", "你说得对"),
      ],
      { now: NOW },
    );
    expect(rows).toHaveLength(0);
  });

  it("取最近的一次反对作为因果前件，不是最早那次", () => {
    const rows = selectPersuasion(
      [
        ep("2026-11-01T00:00:00.000Z", "注入预算", "不行，太长了", ""),
        ep("2026-11-20T02:00:00.000Z", "注入预算", "不同意，会炸", ""),
        ep("2026-11-22T05:30:00.000Z", "注入预算", "", "你说得对"),
      ],
      { now: NOW },
    );
    expect(rows[0].objectionQuote).toBe("不同意，会炸");
  });

  it("超出窗口的不算", () => {
    const rows = selectPersuasion(
      [
        ep("2026-06-01T00:00:00.000Z", "注入预算", "不行", ""),
        ep("2026-06-02T00:00:00.000Z", "注入预算", "", "你说得对"),
      ],
      { now: NOW },
    );
    expect(rows).toHaveLength(0);
  });

  it("未来时刻不念", () => {
    const rows = selectPersuasion(
      [
        ep("2026-11-20T02:00:00.000Z", "注入预算", "不行", ""),
        ep("2026-12-20T05:30:00.000Z", "注入预算", "", "你说得对"),
      ],
      { now: NOW },
    );
    expect(rows).toHaveLength(0);
  });

  it("去重键不含 now：同一对原话连跑两次逐字相同", () => {
    const eps = [
      ep("2026-11-20T02:00:00.000Z", "注入预算", "不行", ""),
      ep("2026-11-22T05:30:00.000Z", "注入预算", "", "你说得对"),
    ];
    const a = persuasionLines(eps, { now: NOW });
    const b = persuasionLines(eps, { now: "2026-12-08T09:00:00.000Z" });
    expect(a).toEqual(b);
  });

  it("行里只有两个时刻与两段原话，没有判词", () => {
    const line = renderPersuasionLine({
      object: "注入预算",
      objectionQuote: "不行，这么改会炸",
      objectionAt: "2026-11-20T02:00:00.000Z",
      acceptQuote: "你说得对，按你说的压到两百字",
      acceptAt: "2026-11-22T05:30:00.000Z",
    });
    expect(line).toContain("关于「注入预算」");
    expect(line).toContain("不行，这么改会炸");
    expect(line).toContain("你说得对");
    expect(line.match(/\d{2}-\d{2} \d{2}:\d{2}/g)).toHaveLength(2);
    expect(line).not.toMatch(/被说服|说服了|自相矛盾|言行不一|打脸|你应该/u);
    // 骨架：把两段原话与两个时刻剥掉后只剩模板字符
    const skeleton = line
      .replace("不行，这么改会炸", "")
      .replace("你说得对，按你说的压到两百字", "")
      .replace(/\d{2}-\d{2} \d{2}:\d{2}/g, "");
    expect(skeleton).toBe("- 关于「注入预算」： 他说「」 →  你说「」");
  });

  it("两段原话逐字相同的重复陈述不算被说服", () => {
    const rows = selectPersuasion(
      [
        ep("2026-11-20T02:00:00.000Z", "注入预算", "不行", ""),
        ep("2026-11-22T05:30:00.000Z", "注入预算", "", "不行"),
      ],
      { now: NOW },
    );
    // 第二句带「不行」但不带接受词 → 本来就不该进
    expect(rows).toHaveLength(0);
  });

  it("标记表都是非空字符串（防误删成空串导致 includes 恒真）", () => {
    for (const m of [...PERSUASION_OBJECTION_MARKERS, ...PERSUASION_ACCEPT_MARKERS]) {
      expect(typeof m).toBe("string");
      expect(m.length).toBeGreaterThan(0);
    }
  });
});
