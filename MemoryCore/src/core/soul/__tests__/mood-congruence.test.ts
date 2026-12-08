import { describe, expect, it } from "vitest";
import {
  BEHAVIOR_MOOD_CONGRUENCE_GAIN,
  behaviorMoodBoost,
  selectBehaviorRows,
} from "../behavior-evidence.js";
import type { SoulEpisode } from "../types.js";

const NOW = "2026-12-08T10:00:00.000Z";
const DAY = 86_400_000;

function ep(partial: Partial<SoulEpisode> & { episodeId: string; at: string }): SoulEpisode {
  return {
    day: partial.at.slice(0, 10),
    kind: "work",
    title: "一次推进",
    object: "",
    participants: ["何晨", "assistant"],
    userStance: "先按这个走",
    agentStance: "改完重排了",
    cost: "",
    outcome: "",
    valence: 0,
    arousal: 0,
    intensity: 0.5,
    evidenceIds: ["m1"],
    sessionId: "s1",
    quote: null,
    affectSource: "none",
    ...partial,
  } as SoulEpisode;
}

const AT = new Date(Date.parse(NOW) - 2 * DAY).toISOString();

/** 同等强度、同一时刻的两件事：唯一能分开它们的只有情绪同向。 */
const NEG = ep({ episodeId: "ep-neg", at: AT, agentStance: "那次事故先把回滚写出来", valence: -0.9 });
const POS = ep({ episodeId: "ep-pos", at: AT, agentStance: "那次发布收尾很顺", valence: 0.9 });

describe("情绪一致性：此刻情绪决定先想起哪一件（ADR-0050）", () => {
  it("低落时先想起当时也难受的那件", () => {
    const rows = selectBehaviorRows([POS, NEG], { now: NOW, moodValence: -0.8 });
    expect(rows[0].quote).toContain("回滚");
  });

  it("心情好时反过来，先想起顺的那件", () => {
    const rows = selectBehaviorRows([NEG, POS], { now: NOW, moodValence: 0.8 });
    expect(rows[0].quote).toContain("发布收尾很顺");
  });

  it("情绪不到门（|v| < 0.4）不做同向偏置：仍按原生排序", () => {
    const rows = selectBehaviorRows([POS, NEG], { now: NOW, moodValence: 0.2 });
    // 同强度同刻 → 落到 id 字典序：ep-neg 在前。
    expect(rows[0].quote).toContain("回滚");
  });

  it("不传情绪就完全是原来的行为：同强度同刻按 id", () => {
    const rows = selectBehaviorRows([POS, NEG], { now: NOW });
    expect(rows[0].quote).toContain("回滚");
  });

  it("增益只加不减，且只有同向才加", () => {
    expect(behaviorMoodBoost(-0.5, -1)).toBeCloseTo(1 + 0.5 * 0.5, 6);
    expect(behaviorMoodBoost(1, -1)).toBe(1);
    expect(behaviorMoodBoost(0, -1)).toBe(1);
    expect(behaviorMoodBoost(-1, 0.2)).toBe(1);
    expect(behaviorMoodBoost(undefined, -1)).toBe(1);
    expect(behaviorMoodBoost(-1, undefined)).toBe(1);
  });

  it("增益上限：1 + gain，不会把权重放大到无穷", () => {
    expect(behaviorMoodBoost(-1, -1)).toBeCloseTo(1 + BEHAVIOR_MOOD_CONGRUENCE_GAIN, 6);
  });

  it("同向偏置不会压过更相关的记忆：话题相关度仍是第一层", () => {
    const relevant = ep({ episodeId: "ep-rel", at: AT, object: "召回精度", agentStance: "召回精度先看数据", valence: 0.9 });
    const offTopic = ep({ episodeId: "ep-off", at: AT, object: "日志格式", agentStance: "日志格式顺手对齐", valence: -0.9 });
    const rows = selectBehaviorRows([offTopic, relevant], { now: NOW, focusText: "召回精度怎么调", moodValence: -1 });
    expect(rows[0].quote).toContain("召回精度");
  });
});
