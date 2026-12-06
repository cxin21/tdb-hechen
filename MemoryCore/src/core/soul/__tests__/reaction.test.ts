import { describe, expect, it } from "vitest";
import { REACTION_MAX_LINES, reactionLinesFromEpisodes } from "../reaction.js";
import type { SoulEpisode } from "../types.js";

function ep(over: Partial<SoulEpisode> & { episodeId: string }): SoulEpisode {
  return {
    at: "2026-11-20T10:00:00.000Z",
    day: "2026-11-20",
    kind: "complaint",
    title: "t",
    object: "o",
    participants: ["user", "assistant"],
    userStance: "这处是你改坏的吧",
    agentStance: "已经回退了",
    cost: "",
    outcome: "",
    valence: -0.5,
    arousal: 0.4,
    intensity: 0.5,
    evidenceIds: ["r1"],
    sessionId: "s1",
    quote: null,
    affectSource: "none",
    ...over,
  } as SoulEpisode;
}

describe("reactionLinesFromEpisodes：把事件聚成「什么情形 → 我一贯怎么应」", () => {
  it("同一情境同一反应、跨两个会话 → 出一条，带上次数与会话数", () => {
    const lines = reactionLinesFromEpisodes([
      ep({ episodeId: "ep-a", sessionId: "s1", agentStance: "已经回退了" }),
      ep({ episodeId: "ep-b", sessionId: "s2", agentStance: "已经补上了" }),
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ when: "被追责", then: "先说清改到哪一步", cases: 2, sessions: 2 });
    expect(lines[0]!.evidenceIds).toEqual(["r1"]);
  });

  it("A7：反应的证据取 outcome（我对这条消息的回复），不是 agentStance（他开口前我上一轮说的话）", () => {
    const lines = reactionLinesFromEpisodes([
      // agentStance 是我上一轮在聊别的（归不上族），outcome 才是这次回应
      ep({ episodeId: "ep-a", sessionId: "s1", agentStance: "哇", outcome: "先承认这处是我改坏的" }),
      ep({ episodeId: "ep-b", sessionId: "s2", agentStance: "好耶", outcome: "先承认我漏了" }),
    ]);
    expect(lines).toHaveLength(1);
    // admit 族优先级高于 status：两句都像「给状态」，但「先承认」那一条先命中 admit
    expect(lines[0]!.when).toBe("被追责");
    expect(lines[0]!.then).toBe("先认下来，再改");
  });

  it("只在同一个会话里出现 → 不算习惯（一次是偶然）", () => {
    expect(
      reactionLinesFromEpisodes([
        ep({ episodeId: "ep-a", sessionId: "s1", agentStance: "已经回退了" }),
        ep({ episodeId: "ep-b", sessionId: "s1", agentStance: "已经补上了" }),
      ]),
    ).toEqual([]);
  });

  it("只出现一次 → 不出句", () => {
    expect(reactionLinesFromEpisodes([ep({ episodeId: "ep-a", agentStance: "已经回退了" })])).toEqual([]);
  });

  it("归不上任何族的反应首句丢掉，不硬塞", () => {
    expect(
      reactionLinesFromEpisodes([
        ep({ episodeId: "ep-a", sessionId: "s1", agentStance: "嗯" }),
        ep({ episodeId: "ep-b", sessionId: "s2", agentStance: "哦" }),
      ]),
    ).toEqual([]);
  });

  it("work 不参与：派活本身不是人格证据", () => {
    expect(
      reactionLinesFromEpisodes([
        ep({ episodeId: "ep-a", sessionId: "s1", kind: "work", agentStance: "已经回退了" }),
        ep({ episodeId: "ep-b", sessionId: "s2", kind: "work", agentStance: "已经补上了" }),
      ]),
    ).toEqual([]);
  });

  it("archived 的事件不参与", () => {
    expect(
      reactionLinesFromEpisodes([
        ep({ episodeId: "ep-a", sessionId: "s1", agentStance: "已经回退了", archivedAt: "2026-11-21T00:00:00.000Z" }),
        ep({ episodeId: "ep-b", sessionId: "s2", agentStance: "已经补上了" }),
      ]),
    ).toEqual([]);
  });

  it("按族优先级首命中：认账压过报状态（先承认再报，和先报再顺带承认是两种人）", () => {
    const lines = reactionLinesFromEpisodes([
      ep({ episodeId: "ep-a", sessionId: "s1", agentStance: "你说得对，已经改好了" }),
      ep({ episodeId: "ep-b", sessionId: "s2", agentStance: "我漏了，已经补上" }),
    ]);
    expect(lines.map((l) => l.then)).toEqual(["先认下来，再改"]);
  });

  it("多族并存时按次数降序，最多 REACTION_MAX_LINES 条，同样输入永远同样顺序", () => {
    const episodes = [
      ...Array.from({ length: 3 }, (_, i) =>
        ep({ episodeId: `ep-c${i}`, sessionId: `s${i}`, kind: "correction", agentStance: "你说得对，我改" }),
      ),
      ep({ episodeId: "ep-d1", sessionId: "s1", kind: "complaint", agentStance: "已经回退了" }),
      ep({ episodeId: "ep-d2", sessionId: "s2", kind: "complaint", agentStance: "已经补上了" }),
    ];
    const first = reactionLinesFromEpisodes(episodes);
    const second = reactionLinesFromEpisodes([...episodes].reverse());
    expect(first.map((l) => l.then)).toEqual(["先认下来，再改", "先说清改到哪一步"]);
    expect(second).toEqual(first);
    expect(first.length).toBeLessThanOrEqual(REACTION_MAX_LINES);
  });

  it("不同情形同一反应只占一行：不写两句逐字相同的话", () => {
    // 生产实测：被追责与被当面指出不对的最高频族都是「先说清改到哪一步」。
    const lines = reactionLinesFromEpisodes([
      ep({ episodeId: "ep-a", sessionId: "s1", kind: "complaint", agentStance: "已经回退了" }),
      ep({ episodeId: "ep-b", sessionId: "s2", kind: "complaint", agentStance: "已经补上了" }),
      ep({ episodeId: "ep-c", sessionId: "s1", kind: "correction", agentStance: "改好了" }),
      ep({ episodeId: "ep-d", sessionId: "s2", kind: "correction", agentStance: "已经配好了" }),
    ]);
    expect(lines.map((l) => l.then)).toEqual(["先说清改到哪一步"]);
  });

  it("反应不同的族优先各占一行，剩下的名额再按次数补", () => {
    const lines = reactionLinesFromEpisodes([
      // status 出现最多，但它只能占一行
      ...Array.from({ length: 4 }, (_, i) =>
        ep({ episodeId: `ep-s${i}`, sessionId: `s${i}`, kind: "complaint", agentStance: "已经回退了" }),
      ),
      ep({ episodeId: "ep-r1", sessionId: "s1", kind: "correction", agentStance: "出在「修订保存」这条链上" }),
      ep({ episodeId: "ep-r2", sessionId: "s2", kind: "correction", agentStance: "问题在列表根本不重查" }),
    ]);
    expect(lines.map((l) => l.then)).toEqual(["先说清改到哪一步", "先把根因指出来"]);
  });
});
