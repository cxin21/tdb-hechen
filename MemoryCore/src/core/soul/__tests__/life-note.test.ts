/**
 * W5 / ADR-0037：生活一条（按话题取、只给事实与时点）。
 *
 * 这一组用例守的是四条判据（ADR-0032 A1/A3、ADR-0033 A1）：
 *   1. 没有话题关联就不注入——不是「退回最近一条」；
 *   2. 只给数据与时点（日期 + 她说过什么），不给结论、不给指令；
 *   3. 工作口径与 doings 不进生活段（处境行已承担）；
 *   4. 同样相关时选谁确定，不看 store 的返回顺序。
 */
import { describe, expect, it } from "vitest";
import { LIFE_NOTE_MAX_CHARS, cleanLifeStatement, renderLifeSection, selectLifeNote } from "../life-note.js";
import type { SoulAgentLifeRow } from "../../store/soul-event-types.js";

function row(patch: Partial<SoulAgentLifeRow> & { statement: string }): SoulAgentLifeRow {
  return {
    life_id: patch.life_id ?? "l1",
    team_id: "t1",
    user_id: "u1",
    agent_id: "a1",
    field: patch.field ?? "likes",
    statement: patch.statement,
    confidence: patch.confidence ?? 0.6,
    evidence_event_ids_json: "[]",
    status: patch.status ?? "active",
    created_at: patch.created_at ?? "2026-12-03T09:00:00.000Z",
    updated_at: patch.updated_at ?? patch.created_at ?? "2026-12-03T09:00:00.000Z",
  };
}

describe("cleanLifeStatement：只留事实", () => {
  it("去掉称谓语与抽取时带上的口头尾巴", () => {
    expect(cleanLifeStatement("我最喜欢白米饭配热汤，很治愈，投这个")).toBe("白米饭配热汤，很治愈");
  });

  it("折叠空白，空串过就是空串", () => {
    expect(cleanLifeStatement("  白米饭   配热汤  ")).toBe("白米饭 配热汤");
    expect(cleanLifeStatement("")).toBe("");
  });
});

describe("selectLifeNote：按话题取一条", () => {
  it("没有共同词就不注入（不做最近一条兜底）", () => {
    const rows = [row({ statement: "白米饭配热汤" })];
    expect(selectLifeNote(rows, { focusText: "帮我看下这个报错" })).toBeNull();
  });

  it("空原话直接不注入", () => {
    expect(selectLifeNote([row({ statement: "白米饭配热汤" })], { focusText: "   " })).toBeNull();
  });

  it("行里有日期、栏名与她自己的话，且不回结论", () => {
    const note = selectLifeNote([row({ statement: "喜欢白米饭配热汤" })], { focusText: "白米饭配什么热汤好" });
    expect(note).not.toBeNull();
    expect(note!.text).toContain("12-03");
    expect(note!.text).toContain("你自己说过");
    expect(note!.text).toContain("喜欢");
    expect(note!.text).toContain("白米饭配热汤");
    expect(note!.text.length).toBeLessThanOrEqual(LIFE_NOTE_MAX_CHARS);
  });

  it("共同词多的优先，压过置信度更高的那条", () => {
    const rows = [
      row({ life_id: "a", statement: "白米饭配热汤", confidence: 0.9, field: "likes" }),
      row({ life_id: "b", statement: "白米饭要热的，热汤配饭最舒服", confidence: 0.3, field: "routine" }),
    ];
    const note = selectLifeNote(rows, { focusText: "白米饭要热的，热汤配饭最舒服吗" });
    expect(note!.lifeId).toBe("b");
    expect(note!.overlap).toBeGreaterThan(1);
  });

  it("工作口径的行不进生活段", () => {
    const rows = [row({ statement: "部署脚本要先跑测试" })];
    expect(selectLifeNote(rows, { focusText: "部署脚本怎么跑" })).toBeNull();
  });

  it("doings 不进生活段（处境行已承担）", () => {
    const rows = [row({ field: "doings", statement: "在写记忆召回" })];
    expect(selectLifeNote(rows, { focusText: "记忆召回写到哪了" })).toBeNull();
  });

  it("同一句话挂在两栏只出一行", () => {
    const rows = [
      row({ life_id: "a", field: "likes", statement: "白米饭配热汤" }),
      row({ life_id: "b", field: "routine", statement: "白米饭配热汤" }),
    ];
    const note = selectLifeNote(rows, { focusText: "白米饭配热汤" });
    expect(note!.lifeId).toBe("a");
  });

  it("同样相关同样置信时按 life_id 定序，不看返回顺序", () => {
    const rows = [
      row({ life_id: "l9", statement: "白米饭配热汤" }),
      row({ life_id: "l2", statement: "热汤配白米饭" }),
    ];
    // 两行同分（共同词个数相同、置信度相同），只有 life_id 能定序。
    expect(selectLifeNote(rows, { focusText: "白米饭配热汤汤配白米饭" })!.lifeId).toBe("l2");
  });

  it("status 不是 active 的行不选", () => {
    const rows = [row({ status: "retired", statement: "白米饭配热汤" })];
    expect(selectLifeNote(rows, { focusText: "白米饭配热汤" })).toBeNull();
  });
});

describe("renderLifeSection：空节不占位", () => {
  it("null 渲染成空串", () => {
    expect(renderLifeSection(null)).toBe("");
  });

  it("有内容时带标题", () => {
    const note = selectLifeNote([row({ statement: "白米饭配热汤" })], { focusText: "白米饭配热汤" });
    const text = renderLifeSection(note);
    expect(text.startsWith("## 【你最近在过的日子】")).toBe(true);
    expect(text.split(String.fromCharCode(10))[1]!.startsWith("- ")).toBe(true);
  });
});
