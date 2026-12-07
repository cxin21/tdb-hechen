import { describe, expect, it } from "vitest";
import {
  CONSOLIDATE_MAX_PROPOSALS,
  buildConsolidatePrompt,
  consolidateEvidenceHash,
  consolidateKeyOf,
  createConsolidator,
  gateConsolidation,
  parseConsolidateOutput,
} from "../consolidate-runner.js";
import type { SoulNarrativeRow } from "../../store/soul-event-types.js";

const NOW = "2026-12-07T12:00:00.000Z";

function chapter(overrides: Partial<SoulNarrativeRow> = {}): SoulNarrativeRow {
  return {
    chapter_id: "narr-1",
    team_id: "team-1",
    user_id: "user-1",
    agent_id: "agent-1",
    period_start: "2026-11-02T00:00:00.000Z",
    period_end: "2026-11-09T00:00:00.000Z",
    title: "把门禁补完的那一周",
    summary: "她连着四天在补门禁，中间被拉去救过一次线上。",
    turning_points_json: "[]",
    lessons_json: "[]",
    version: 1,
    hash: "hash-1",
    supersedes_id: null,
    status: "active",
    created_at: "2026-11-10T00:00:00.000Z",
    salience: 0.8,
    access_count: 0,
    last_accessed_at: null,
    updated_at: null,
    ...overrides,
  };
}

const SUMMARY = [
  "11-03 那天她说先把门禁补完，他提了三次缩短范围，她两次照做，第三次还是把范围留了下来。",
  "11-06 他把票关了，她没再提这件事，只是把注释补了两行。",
].join("");

describe("consolidate 幂等键：同一批证据只允许一条重述", () => {
  it("证据顺序不影响 hash", () => {
    const a = consolidateEvidenceHash(["ep-a", "ep-b", "ep-c"]);
    const b = consolidateEvidenceHash(["ep-c", "ep-a", "ep-b"]);
    expect(a).toBe(b);
  });

  it("目标章的版本或内容变了，hash 就换", () => {
    const a = consolidateEvidenceHash(["ep-a", "ep-b"], [{ chapterId: "narr-1", version: 1, hash: "h1" }]);
    const b = consolidateEvidenceHash(["ep-a", "ep-b"], [{ chapterId: "narr-1", version: 2, hash: "h1" }]);
    expect(a).not.toBe(b);
  });

  it("键不含 now：同一批证据隔多久都是同一个键", () => {
    const hash = consolidateEvidenceHash(["ep-a", "ep-b"]);
    const key = consolidateKeyOf({ tenantTag: "t1", windowStart: "2026-11-02T00:00:00.000Z", windowEnd: "2026-11-09T00:00:00.000Z", evidenceHash: hash });
    expect(key).toBe("consol:t1:2026-11-02:2026-11-09:" + hash);
  });
});

describe("consolidate 五道门", () => {
  it("没有目标章：no_target", () => {
    expect(gateConsolidation({ target: null, evidenceIds: ["ep-a", "ep-b"], now: NOW }).code).toBe("no_target");
  });

  it("周期不成对：struct", () => {
    const target = chapter({ period_end: "" });
    expect(gateConsolidation({ target, evidenceIds: ["ep-a", "ep-b"], now: NOW }).code).toBe("struct");
  });

  it("已经是重述章：不再重述（不套娃）", () => {
    const target = chapter({ revision_kind: "retrospective_revision" });
    expect(gateConsolidation({ target, evidenceIds: ["ep-a", "ep-b"], now: NOW }).code).toBe("struct");
  });

  it("证据不足两条：evidence_missing", () => {
    expect(gateConsolidation({ target: chapter(), evidenceIds: ["ep-a"], now: NOW }).code).toBe("evidence_missing");
  });

  it("证据在库里查不到：evidence_missing（不拿窗口集合冒充）", () => {
    const verified = new Set(["ep-a"]);
    expect(gateConsolidation({ target: chapter(), evidenceIds: ["ep-a", "ep-b"], verifiedIds: verified, now: NOW }).code).toBe("evidence_missing");
  });

  it("冷却期内：cooldown；过了冷却才放行", () => {
    const recent = "2026-11-20T00:00:00.000Z";
    expect(gateConsolidation({ target: chapter(), evidenceIds: ["ep-a", "ep-b"], lastRunAt: recent, now: NOW }).code).toBe("cooldown");
    expect(gateConsolidation({ target: chapter(), evidenceIds: ["ep-a", "ep-b"], lastRunAt: "2026-10-01T00:00:00.000Z", now: NOW }).code).toBe("ok");
  });
});

describe("consolidate 提示词与解析", () => {
  const episodes = [
    { episodeId: "ep-a", at: "2026-11-03T02:00:00.000Z", kind: "decision", title: "决定先补门禁", userStance: "先把门禁补完", agentStanceFull: "我把范围缩到一半" },
    { episodeId: "ep-b", at: "2026-11-06T02:00:00.000Z", kind: "correction", title: "被要求补注释", userStance: "注释也补两行", agentStanceFull: "我补了注释" },
  ] as any;
  const ctx = { target: { chapterId: "narr-1", periodStart: "2026-11-02T00:00:00.000Z", periodEnd: "2026-11-09T00:00:00.000Z", title: "补门禁", summary: "那一周在补门禁" }, episodes, now: NOW };

  it("提示词带上那一周的时点、当时的写法与每条证据的原文", () => {
    const prompt = buildConsolidatePrompt(ctx);
    expect(prompt).toContain("2026-11-02 ~ 2026-11-09");
    expect(prompt).toContain("当时的写法：补门禁");
    expect(prompt).toContain("ep-a");
    expect(prompt).toContain("他说：先把门禁补完");
  });

  it("合格输出被接受：title/summary/lessons/proposals 都过检", () => {
    const raw = JSON.stringify({
      title: "把门禁补完的那一周",
      summary: SUMMARY,
      lessons: ["那一周她把范围留下了，代价是多花了两天"],
      proposals: [{ kind: "preference", statement: "我宁可多花两天也不缩范围", evidenceEpisodeIds: ["ep-a", "ep-b"] }],
    });
    const parsed = parseConsolidateOutput(raw, new Set(["ep-a", "ep-b"]));
    expect(parsed?.title).toBe("把门禁补完的那一周");
    expect(parsed?.lessons).toHaveLength(1);
    expect(parsed?.proposals[0].evidenceEpisodeIds).toEqual(["ep-a", "ep-b"]);
  });

  it("summary 里出现结论词：整体拒（不写带结论的自我史）", () => {
    const raw = JSON.stringify({ title: "那一周", summary: SUMMARY + "这说明她是个坚持的人。", lessons: [] });
    expect(parseConsolidateOutput(raw, new Set(["ep-a", "ep-b"]))).toBeNull();
  });

  it("proposal 挂了假证据 id：整条丢掉，不影响 summary", () => {
    const raw = JSON.stringify({
      title: "那一周",
      summary: SUMMARY,
      proposals: [{ kind: "boundary", statement: "我不接临时加塞的活", evidenceEpisodeIds: ["ep-fake", "ep-a"] }],
    });
    const parsed = parseConsolidateOutput(raw, new Set(["ep-a", "ep-b"]));
    expect(parsed).not.toBeNull();
    expect(parsed?.proposals).toEqual([]);
  });

  it("summary 太短或太长：整体拒", () => {
    expect(parseConsolidateOutput(JSON.stringify({ title: "短", summary: "太短了" }), new Set(["ep-a", "ep-b"]))).toBeNull();
    expect(parseConsolidateOutput(JSON.stringify({ title: "长", summary: "字".repeat(601) }), new Set(["ep-a", "ep-b"]))).toBeNull();
  });

  it("不是 JSON：整体拒", () => {
    expect(parseConsolidateOutput("我觉得那一周挺好的", new Set(["ep-a", "ep-b"]))).toBeNull();
  });

  it("runner 抛错：返回 null 而不是把整轮人格维护带崩", async () => {
    const consolidator = createConsolidator({ run: async () => { throw new Error("boom"); } });
    await expect(consolidator(ctx)).resolves.toBeNull();
  });

  it("proposal 条数受上限约束", () => {
    const many = Array.from({ length: CONSOLIDATE_MAX_PROPOSALS + 3 }, () => ({
      kind: "preference",
      statement: "我宁可多花两天也不缩范围",
      evidenceEpisodeIds: ["ep-a", "ep-b"],
    }));
    const parsed = parseConsolidateOutput(JSON.stringify({ title: "那一周", summary: SUMMARY, proposals: many }), new Set(["ep-a", "ep-b"]));
    expect(parsed?.proposals).toHaveLength(CONSOLIDATE_MAX_PROPOSALS);
  });
});