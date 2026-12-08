/**
 * 欠着的回答（ADR-0053）：他问过、我后面没接上。
 *
 * 判据取向：宁可漏，不可错判。错判成「没答」会让尾巴念一句不存在的话。
 */
import { describe, expect, it } from "vitest";
import type { SoulEpisode } from "../types.js";
import {
  MISSED_ANSWER_WINDOW_DAYS,
  isQuestion,
  missedAnswerLine,
  renderMissedAnswerLine,
  selectMissedAnswers,
} from "../missed-answer.js";

const NOW = "2026-12-08T09:00:00.000Z";

function ep(args: {
  id: string;
  at: string;
  role?: "user" | "assistant";
  text?: string;
  reply?: string;
}): SoulEpisode {
  return {
    episodeId: args.id,
    at: args.at,
    day: args.at.slice(0, 10),
    kind: "work",
    title: "t",
    object: "",
    participants: ["user", "assistant"],
    userStance: "",
    agentStance: args.reply ?? "",
    cost: "",
    outcome: "",
    valence: 0,
    arousal: 0,
    intensity: 0,
    evidenceIds: [],
    sessionId: "s1",
    quote: args.text === undefined ? null : { text: args.text, role: args.role ?? "user", recordId: "r-" + args.id },
    affectSource: "none",
  } as SoulEpisode;
}

describe("欠着的回答：他问过、我没接上", () => {
  it("他问了、后面我也提了同一件事 → 算答过，不念", () => {
    const rows = [
      ep({ id: "a", at: "2026-12-07T02:00:00.000Z", text: "缓存对账那个脚本你什么时候能给我？" }),
      ep({ id: "b", at: "2026-12-07T02:01:00.000Z", role: "assistant", text: "缓存对账的脚本我明天给。" }),
    ];
    expect(selectMissedAnswers(rows, { now: NOW })).toHaveLength(0);
  });

  it("他问了、我下一句拐到别处 → 念出原话与时刻", () => {
    const rows = [
      ep({ id: "a", at: "2026-12-07T02:00:00.000Z", text: "缓存对账那个脚本你什么时候能给我？" }),
      ep({ id: "b", at: "2026-12-07T02:01:00.000Z", role: "assistant", text: "先说说部署窗口吧。" }),
    ];
    const picked = selectMissedAnswers(rows, { now: NOW });
    expect(picked).toHaveLength(1);
    expect(picked[0].question).toBe("缓存对账那个脚本你什么时候能给我？");
    const line = renderMissedAnswerLine(picked[0]);
    expect(line).toContain("他问过「缓存对账那个脚本你什么时候能给我？」");
    expect(line).toContain("我一直没答");
    expect(line).toMatch(/^- \d{2}-\d{2} \d{2}:\d{2} /u);
  });

  it("同一事件里我的下一条回复提到了同一件事 → 算答过", () => {
    const rows = [
      ep({ id: "a", at: "2026-12-07T02:00:00.000Z", text: "缓存对账那个脚本你什么时候能给我？", reply: "缓存对账的脚本明天给你。" }),
    ];
    expect(selectMissedAnswers(rows, { now: NOW })).toHaveLength(0);
  });

  it("他又问了一遍 → 前一次作废，不念旧的那一遍", () => {
    const rows = [
      ep({ id: "a", at: "2026-12-01T02:00:00.000Z", text: "缓存对账那个脚本你什么时候能给我？" }),
      ep({ id: "b", at: "2026-12-07T02:00:00.000Z", text: "缓存对账脚本到底什么时候给我？" }),
    ];
    const picked = selectMissedAnswers(rows, { now: NOW });
    expect(picked).toHaveLength(1);
    expect(picked[0].at).toBe("2026-12-07T02:00:00.000Z");
  });

  it("不是问句就不算（陈述句 / 太短 / 太长）", () => {
    expect(isQuestion("把缓存对账那个脚本给我。")).toBe(false);
    expect(isQuestion("嗯？")).toBe(false);
    expect(isQuestion("？".repeat(70))).toBe(false); // 超过 60 字的长段不是一句话
    expect(isQuestion("缓存对账那个脚本你什么时候能给我？")).toBe(true);
    const rows = [ep({ id: "a", at: "2026-12-07T02:00:00.000Z", text: "把缓存对账那个脚本给我。" })];
    expect(selectMissedAnswers(rows, { now: NOW })).toHaveLength(0);
  });

  it("超窗不念：两周前的问句不再提", () => {
    const rows = [ep({ id: "a", at: "2026-11-01T02:00:00.000Z", text: "缓存对账那个脚本你什么时候能给我？" })];
    expect(selectMissedAnswers(rows, { now: NOW })).toHaveLength(0);
    const inside = [ep({ id: "a", at: "2026-12-04T02:00:00.000Z", text: "缓存对账那个脚本你什么时候能给我？" })];
    expect(selectMissedAnswers(inside, { now: NOW, windowDays: MISSED_ANSWER_WINDOW_DAYS })).toHaveLength(1);
  });

  it("未来时刻不提前念", () => {
    const rows = [ep({ id: "a", at: "2026-12-09T02:00:00.000Z", text: "缓存对账那个脚本你什么时候能给我？" })];
    expect(selectMissedAnswers(rows, { now: NOW })).toHaveLength(0);
  });

  it("我自言自语提到同一件事不算答（只看我说的话）", () => {
    const rows = [
      ep({ id: "a", at: "2026-12-07T02:00:00.000Z", text: "缓存对账那个脚本你什么时候能给我？" }),
      ep({ id: "b", at: "2026-12-07T03:00:00.000Z", role: "assistant", text: "今天有点累。" }),
    ];
    expect(selectMissedAnswers(rows, { now: NOW })).toHaveLength(1);
  });

  it("只留一条：多条欠答时取最近的", () => {
    const rows = [
      ep({ id: "a", at: "2026-12-03T02:00:00.000Z", text: "部署窗口定在哪一天比较好？" }),
      ep({ id: "b", at: "2026-12-06T02:00:00.000Z", text: "缓存对账那个脚本你什么时候能给我？" }),
    ];
    const picked = selectMissedAnswers(rows, { now: NOW });
    expect(picked).toHaveLength(1);
    expect(picked[0].question).toContain("缓存对账");
  });

  it("幂等：同一批事件、不同 now 两次输出逐字相同；没有欠答就是空串", () => {
    const rows = [ep({ id: "a", at: "2026-12-07T02:00:00.000Z", text: "缓存对账那个脚本你什么时候能给我？" })];
    const one = missedAnswerLine(rows, { now: NOW });
    const two = missedAnswerLine(rows, { now: "2026-12-08T10:00:00.000Z" });
    expect(one).toBe(two);
    expect(one).not.toBe("");
    expect(missedAnswerLine([], { now: NOW })).toBe("");
  });

  it("归档行不参与", () => {
    const row = ep({ id: "a", at: "2026-12-07T02:00:00.000Z", text: "缓存对账那个脚本你什么时候能给我？" });
    expect(selectMissedAnswers([{ ...row, archivedAt: "2026-12-08T00:00:00.000Z" } as SoulEpisode], { now: NOW })).toHaveLength(0);
  });
});
