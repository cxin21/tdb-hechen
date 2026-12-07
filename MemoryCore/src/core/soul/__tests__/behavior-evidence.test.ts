import { describe, expect, it } from "vitest";
import {
  BEHAVIOR_MAX_ROWS,
  BEHAVIOR_QUOTE_MAX_CHARS,
  behaviorQuote,
  behaviorStamp,
  selectBehaviorRows,
} from "../behavior-evidence.js";
import type { SoulEpisode } from "../types.js";

const NOW = "2026-11-07T12:00:00.000Z";

function ep(over: Record<string, unknown> = {}): SoulEpisode {
  return {
    episodeId: "ep-x",
    at: "2026-11-06T09:20:00.000Z",
    day: "2026-11-06",
    kind: "correction",
    title: "他把一条没跑过的结论按回去",
    object: "复现",
    participants: ["他", "我"],
    userStance: "他说：先跑一遍真的",
    agentStance: "我说：好",
    agentStanceFull: "我先跑了一遍复现，把日志抓全再改。",
    cost: "",
    outcome: "他点头了",
    valence: 0,
    arousal: 0,
    intensity: 0,
    evidenceIds: ["r1"],
    sessionId: "s1",
    quote: "",
    affectSource: "rule",
    ...over,
  } as unknown as SoulEpisode;
}

describe("behavior-evidence：注入面的行为事实选择", () => {
  it("behaviorQuote：压成单行、去行尾标点、超长截断、空白算不可用", () => {
    expect(behaviorQuote("  好，我先把复现跑出来。 ")).toBe("好，我先把复现跑出来");
    expect(behaviorQuote("我先跑了一遍\n再改；")).toBe("我先跑了一遍 再改");
    expect(behaviorQuote("a".repeat(120)).length).toBe(BEHAVIOR_QUOTE_MAX_CHARS);
    expect(behaviorQuote("   ")).toBe("");
    expect(behaviorQuote(undefined)).toBe("");
  });

  it("behaviorStamp：按本地时区给 MM-DD HH:mm，非法时刻返回空串", () => {
    // 不带时区的串按本地墙钟解析，期望值在任何时区都成立。
    expect(behaviorStamp("2026-11-06T09:20:00")).toBe("11-06 09:20");
    // 带 Z 的是 UTC：必须换算成本地，不能直接切前 16 位（否则 +08 偏 8 小时）。
    const utc = "2026-11-06T09:20:00.000Z";
    const d = new Date(utc);
    const p = (n: number): string => String(n).padStart(2, "0");
    expect(behaviorStamp(utc)).toBe(
      p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes()),
    );
    expect(behaviorStamp("")).toBe("");
    expect(behaviorStamp("昨天")).toBe("");
    expect(behaviorStamp(undefined)).toBe("");
  });

  it("只留：窗口内、她说过话、当时对方也在说", () => {
    const rows = selectBehaviorRows(
      [
        ep(),
        ep({ episodeId: "ep-arch", archivedAt: "2026-11-06T10:00:00.000Z" }),
        ep({ episodeId: "ep-future", at: "2026-11-08T09:20:00.000Z" }),
        ep({ episodeId: "ep-old", at: "2026-10-01T09:20:00.000Z" }),
        // 独白行必须用不同原话：否则会被「同一句原话只留一次」先去重，这条用例就测不到
        // userStance 守卫（第一版正是被去重掩盖，变异后仍绿）。
        ep({ episodeId: "ep-solo", userStance: "   ", agentStanceFull: "我先跑了一遍复现，这句只有我在说。" }),
        ep({ episodeId: "ep-mute", agentStance: "", agentStanceFull: "" }),
      ],
      { now: NOW },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({ at: "2026-11-06T09:20:00.000Z", kindLabel: "纠正", quote: "我先跑了一遍复现，把日志抓全再改" });
  });

  it("同一句原话只留一次（复述不增加信息）", () => {
    const rows = selectBehaviorRows(
      [ep({ episodeId: "ep-a" }), ep({ episodeId: "ep-b", at: "2026-11-05T09:20:00.000Z" })],
      { now: NOW },
    );
    expect(rows).toHaveLength(1);
  });

  it("本轮话题命中排前面，即便那条更旧", () => {
    const rows = selectBehaviorRows(
      [
        ep({ episodeId: "ep-new", at: "2026-11-06T09:20:00.000Z", agentStanceFull: "我把报表的对齐调好了。" }),
        ep({ episodeId: "ep-old", at: "2026-11-01T09:20:00.000Z", agentStanceFull: "我先跑了一遍复现，日志抓全再改。" }),
      ],
      { now: NOW, focusText: "复现和日志" },
    );
    expect(rows[0]?.quote).toContain("复现");
  });

  it("缺省最多 6 条，可下调，不可上调", () => {
    const many = Array.from({ length: 9 }, (_, i) =>
      ep({ episodeId: "ep-" + i, at: "2026-11-0" + ((i % 6) + 1) + "T09:2" + i + ":00.000Z", agentStanceFull: "第" + i + "次我先跑了一遍复现。" }),
    );
    expect(selectBehaviorRows(many, { now: NOW })).toHaveLength(BEHAVIOR_MAX_ROWS);
    expect(selectBehaviorRows(many, { now: NOW, limit: 2 })).toHaveLength(2);
    expect(selectBehaviorRows(many, { now: NOW, limit: 99 })).toHaveLength(BEHAVIOR_MAX_ROWS);
  });

  it("同一时刻按 episodeId 升序，保证两次装配一致", () => {
    const rows = selectBehaviorRows(
      [
        ep({ episodeId: "ep-z", agentStanceFull: "我先跑了一遍复现 A。" }),
        ep({ episodeId: "ep-a", agentStanceFull: "我先跑了一遍复现 B。" }),
      ],
      { now: NOW },
    );
    expect(rows.map((r) => r.quote)).toEqual(["我先跑了一遍复现 B", "我先跑了一遍复现 A"]);
  });

  it("now 不可解析或事件全在窗口外时返回空数组", () => {
    expect(selectBehaviorRows([ep()], { now: "not-a-date" })).toEqual([]);
    expect(selectBehaviorRows([ep({ at: "2026-11-04T09:20:00.000Z" })], { now: NOW, windowDays: 1 })).toEqual([]);
    expect(selectBehaviorRows([], { now: NOW })).toEqual([]);
  });
});
