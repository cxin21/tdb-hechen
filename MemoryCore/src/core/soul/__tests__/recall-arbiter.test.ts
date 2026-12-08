import { describe, expect, it } from "vitest";
import { RECALL_MAX_LINES, arbitrateRecall, type RecallCandidate } from "../recall-arbiter.js";

const NOW = "2026-12-08T08:00:00.000Z";

function cand(kind: RecallCandidate["kind"], object: string, at: string, line: string): RecallCandidate {
  return { kind, object, at, line };
}

const STANCE = cand("stance", "召回精度", "2026-12-05T02:00:00.000Z", "- 关于「召回精度」：11-28 03:00 「A」 → 12-05 02:00 「B」");
const RECUR = cand("recurrence", "注入预算", "2026-12-06T02:00:00.000Z", "- 「注入预算」这次是第 3 回：11-08、11-28、12-06");
const PERSU = cand("persuasion", "答复语气", "2026-12-02T02:00:00.000Z", "- 关于「答复语气」：11-26 03:00 他说「A」 → 12-02 02:00 你说「B」");

describe("回顾仲裁：一轮只念一件相关的事", () => {
  it("话题沾哪件就念哪件（三条候选里只有一条被选中）", () => {
    expect(arbitrateRecall([STANCE, RECUR, PERSU], { focusText: "注入预算又超了", now: NOW })).toBe(RECUR.line);
    expect(arbitrateRecall([STANCE, RECUR, PERSU], { focusText: "召回精度怎么算", now: NOW })).toBe(STANCE.line);
    expect(arbitrateRecall([STANCE, RECUR, PERSU], { focusText: "答复语气太硬了", now: NOW })).toBe(PERSU.line);
  });

  it("永远只返回一行，哪怕三条都沾一点", () => {
    const out = arbitrateRecall([STANCE, RECUR, PERSU], { focusText: "召回精度、注入预算、答复语气", now: NOW });
    expect(out).toContain("-");
    expect(out.includes(STANCE.line) && out.includes(RECUR.line)).toBe(false);
    expect(RECALL_MAX_LINES).toBe(1);
  });

  it("一个话题词都不沾就不念（宁可沉默也不复读）", () => {
    expect(arbitrateRecall([STANCE, RECUR, PERSU], { focusText: "今天天气怎么样", now: NOW })).toBe("");
  });

  it("话题太短（两个字以下是附和）不做回顾", () => {
    expect(arbitrateRecall([STANCE], { focusText: "嗯", now: NOW })).toBe("");
    expect(arbitrateRecall([STANCE], { focusText: "  ", now: NOW })).toBe("");
  });

  it("沾得多的优先：只沾一个词 vs 沾两个词", () => {
    const weak = cand("stance", "召回", "2026-12-07T02:00:00.000Z", "WEAK");
    const strong = cand("recurrence", "召回精度", "2026-12-01T02:00:00.000Z", "STRONG");
    expect(arbitrateRecall([weak, strong], { focusText: "召回精度还是要看数据", now: NOW })).toBe("STRONG");
  });

  it("同等相关度时更近的优先", () => {
    const old = cand("stance", "注入预算", "2026-11-01T00:00:00.000Z", "OLD");
    const fresh = cand("recurrence", "注入预算", "2026-12-06T00:00:00.000Z", "FRESH");
    expect(arbitrateRecall([old, fresh], { focusText: "注入预算还是超", now: NOW })).toBe("FRESH");
  });

  it("同相关度同刻时按固定顺序：改口 → 重复 → 被说服（不靠传入顺序）", () => {
    const at = "2026-12-06T00:00:00.000Z";
    const s = cand("stance", "注入预算", at, "STANCE");
    const r = cand("recurrence", "注入预算", at, "RECUR");
    const p = cand("persuasion", "注入预算", at, "PERSU");
    expect(arbitrateRecall([p, r, s], { focusText: "注入预算", now: NOW })).toBe("STANCE");
    expect(arbitrateRecall([r, p], { focusText: "注入预算", now: NOW })).toBe("RECUR");
    expect(arbitrateRecall([p], { focusText: "注入预算", now: NOW })).toBe("PERSU");
  });

  it("空行或空 object 的候选直接出局", () => {
    const blank = cand("stance", "注入预算", "2026-12-06T00:00:00.000Z", "   ");
    const noObject = cand("recurrence", "", "2026-12-06T00:00:00.000Z", "NOOBJ");
    expect(arbitrateRecall([blank, noObject], { focusText: "注入预算", now: NOW })).toBe("");
  });

  it("时刻不可解析时排到最后，而不是把整条丢掉", () => {
    const bad = cand("stance", "注入预算", "not-a-time", "BAD");
    const good = cand("recurrence", "注入预算", "2026-12-06T00:00:00.000Z", "GOOD");
    expect(arbitrateRecall([bad, good], { focusText: "注入预算", now: NOW })).toBe("GOOD");
    expect(arbitrateRecall([bad], { focusText: "注入预算", now: NOW })).toBe("BAD");
  });

  it("幂等：同一批候选与话题，两次结果逐字相同", () => {
    const a = arbitrateRecall([STANCE, RECUR, PERSU], { focusText: "注入预算超了", now: NOW });
    const b = arbitrateRecall([STANCE, RECUR, PERSU], { focusText: "注入预算超了", now: "2026-12-09T00:00:00.000Z" });
    expect(a).toBe(b);
  });

  it("没有候选时返回空串", () => {
    expect(arbitrateRecall([], { focusText: "注入预算", now: NOW })).toBe("");
  });
});
