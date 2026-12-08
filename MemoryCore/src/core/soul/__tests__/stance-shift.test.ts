import { describe, expect, it } from "vitest";
import {
  STANCE_LINE_MAX_CHARS,
  hasRetraction,
  renderStanceLine,
  selectStanceShifts,
  stanceShiftLine,
} from "../stance-shift.js";
import type { SoulEpisode } from "../types.js";
import { behaviorStamp } from "../behavior-evidence.js";

const NOW = "2026-12-08T10:00:00.000Z";

function ep(partial: Partial<SoulEpisode> & { episodeId: string; at: string }): SoulEpisode {
  return {
    day: partial.at.slice(0, 10),
    kind: "work",
    title: "一次推进",
    object: "",
    participants: ["何晨", "assistant"],
    userStance: "",
    agentStance: "",
    cost: "",
    outcome: "",
    valence: 0,
    arousal: 0,
    intensity: 0.3,
    evidenceIds: ["m1"],
    sessionId: "s1",
    quote: null,
    affectSource: "none",
    ...partial,
  };
}

const earlier = ep({
  episodeId: "ep-a",
  at: "2026-11-01T02:00:00.000Z",
  object: "召回精度",
  agentStance: "召回精度先堆数据量就行",
});
const later = ep({
  episodeId: "ep-b",
  at: "2026-12-05T06:00:00.000Z",
  object: "召回精度",
  agentStance: "改主意了，召回精度不能只看数据量",
});

describe("stance-shift：只认明确改口标记 + 同一 object", () => {
  it("前后两条原话并置成一行，带两个时刻", () => {
    const shifts = selectStanceShifts([earlier, later], { now: NOW });
    expect(shifts).toHaveLength(1);
    expect(shifts[0]).toMatchObject({
      object: "召回精度",
      side: "agent",
      quoteA: "召回精度先堆数据量就行",
      quoteB: "改主意了，召回精度不能只看数据量",
    });
    const line = renderStanceLine(shifts[0]);
    expect(line).toBe(
      "- 关于「召回精度」：" +
        behaviorStamp(earlier.at) +
        " 「召回精度先堆数据量就行」 → " +
        behaviorStamp(later.at) +
        " 「改主意了，召回精度不能只看数据量」",
    );
    expect(line.length).toBeLessThanOrEqual(STANCE_LINE_MAX_CHARS);
  });

  it("后一句没有改口标记就不念（补充/换说法不是改口）", () => {
    const noMark = ep({
      episodeId: "ep-c",
      at: "2026-12-05T06:00:00.000Z",
      object: "召回精度",
      agentStance: "召回精度还得看中文分词",
    });
    expect(selectStanceShifts([earlier, noMark], { now: NOW })).toEqual([]);
    expect(stanceShiftLine([earlier, noMark], { now: NOW })).toBe("");
  });

  it("object 不逐字相等就不并（宁可漏，不可错并）", () => {
    const otherObject = ep({
      episodeId: "ep-d",
      at: "2026-12-05T06:00:00.000Z",
      object: "召回延迟",
      agentStance: "改主意了，召回延迟不能只看平均",
    });
    expect(selectStanceShifts([earlier, otherObject], { now: NOW })).toEqual([]);
  });

  it("未来时刻不提前念", () => {
    const future = ep({
      episodeId: "ep-e",
      at: "2026-12-20T06:00:00.000Z",
      object: "召回精度",
      agentStance: "改主意了，召回精度不能只看数据量",
    });
    expect(selectStanceShifts([earlier, future], { now: NOW })).toEqual([]);
  });

  it("超过 90 天窗口就不念", () => {
    const old = ep({
      episodeId: "ep-f",
      at: "2026-08-01T06:00:00.000Z",
      object: "召回精度",
      agentStance: "改主意了，召回精度不能只看数据量",
    });
    expect(selectStanceShifts([earlier, old], { now: NOW })).toEqual([]);
  });

  it("归档事件不参与", () => {
    const archived = { ...later, archivedAt: "2026-12-06T00:00:00.000Z" } as SoulEpisode;
    expect(selectStanceShifts([earlier, archived], { now: NOW })).toEqual([]);
  });

  it("同一行绝不混两侧：他说的前句 + 我说的后句不算改口", () => {
    const userSay = ep({
      episodeId: "ep-g",
      at: "2026-11-01T02:00:00.000Z",
      object: "召回精度",
      userStance: "召回精度先堆数据量就行",
    });
    expect(selectStanceShifts([userSay, later], { now: NOW })).toEqual([]);
  });

  it("用户自己的改口也能念（side=user）", () => {
    const userLater = ep({
      episodeId: "ep-h",
      at: "2026-12-05T06:00:00.000Z",
      object: "召回精度",
      userStance: "改主意了，召回精度不能只看数据量",
    });
    const userSay = ep({
      episodeId: "ep-i",
      at: "2026-11-01T02:00:00.000Z",
      object: "召回精度",
      userStance: "召回精度先堆数据量就行",
    });
    const shifts = selectStanceShifts([userSay, userLater], { now: NOW });
    expect(shifts).toHaveLength(1);
    expect(shifts[0].side).toBe("user");
  });

  it("同一句复述不算改口（原话必须不同）", () => {
    const repeat = ep({
      episodeId: "ep-j",
      at: "2026-12-05T06:00:00.000Z",
      object: "召回精度",
      agentStance: "改主意了，召回精度不能只看数据量",
    });
    const same = ep({
      episodeId: "ep-k",
      at: "2026-11-01T02:00:00.000Z",
      object: "召回精度",
      agentStance: "改主意了，召回精度不能只看数据量",
    });
    expect(selectStanceShifts([same, repeat], { now: NOW })).toEqual([]);
  });

  it("幂等：now 只影响窗口，不参与排序键——同一天不同时刻结果一致", () => {
    const a = selectStanceShifts([earlier, later], { now: NOW });
    const b = selectStanceShifts([earlier, later], { now: "2026-12-08T23:59:00.000Z" });
    expect(a).toEqual(b);
    expect(renderStanceLine(a[0])).toBe(renderStanceLine(b[0]));
  });

  it("limit=0 不输出", () => {
    expect(selectStanceShifts([earlier, later], { now: NOW, limit: 0 })).toEqual([]);
  });

  it("标记词识别是闭集：转折词不算改口", () => {
    expect(hasRetraction("改主意了")).toBe(true);
    expect(hasRetraction("不过这版先这样")).toBe(false);
    expect(hasRetraction("")).toBe(false);
  });
});
