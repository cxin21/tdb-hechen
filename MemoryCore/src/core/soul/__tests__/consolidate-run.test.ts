/**
 * ADR-0039 巩固通道的执行器（真实临时库 + 真实 tick）：
 * 周章落库 → 挑一章回头重写 → 重述章 + 提案 + 账本；再跑必须幂等（duplicate / cooldown），
 * 模型交不出合格重述时记 rejected 而不写章，且不毒化下一轮重试。
 *
 * 只喂时间戳，不 sleep：同一输入重放两次必须同结果。
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../../store/sqlite.js";
import { runSoulMaintenanceTick } from "../../lifecycle/lifecycle-scheduler.js";
import { runConsolidation } from "../consolidate-run.js";
import { narrativeInjectionLines, renderNarrativeLine, tenantTagOf, retroLineText } from "../narrative.js";
import { resolveSoulConfig, type SoulEpisode } from "../types.js";
import { consolidateEvidenceHash, consolidateKeyOf, type ConsolidateContext, type ConsolidateResult } from "../consolidate-runner.js";

const TENANT = { teamId: "t1", userId: "u1", agentId: "a1" };
const DAY = 86_400_000;

function tmpDb(): string {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), "soul-consolidate-")), "vectors.db");
}

function makeStore(): VectorStore {
  const store = new VectorStore(tmpDb(), 0);
  const res = store.init();
  if (store.isDegraded()) throw new Error("临时库初始化降级（环境问题）：" + res.reason);
  return store;
}

function dbOf(store: VectorStore) {
  return (store as unknown as { db: import("node:sqlite").DatabaseSync }).db;
}

function weekAgo(n: number) {
  const base = new Date();
  const dayStart = Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate());
  const sinceMonday = (base.getUTCDay() + 6) % 7;
  const start = dayStart - sinceMonday * DAY - n * 7 * DAY;
  const end = start + 7 * DAY;
  const at = (day: number) => new Date(start + day * DAY + 3 * 3_600_000).toISOString();
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString(), at };
}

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
    arousal: 0.4,
    intensity: 0.5,
    evidenceIds: ["m1"],
    sessionId: "s1",
    quote: null,
    affectSource: "lexicon",
    ...partial,
  };
}

const REWRITE: ConsolidateResult = {
  title: "那次纠错之后：先给结论",
  summary: "10-07 你把答复截断了，我改成先说结论再展开；10-09 又按这个顺序重排了一次。",
  lessons: ["先给结论再展开"],
  proposals: [
    {
      kind: "preference",
      statement: "你要的答复先给结论，再展开过程",
      evidenceEpisodeIds: ["ep-fix", "ep-work"],
    },
  ],
};

async function seedWeek(store: VectorStore) {
  const week = weekAgo(1);
  store.commitSoulEpisodes(TENANT, [
    ep({ episodeId: "ep-fix", at: week.at(1), kind: "correction", title: "答复被截断，被指出来", userStance: "你把结论截断了", agentStance: "改完先说结论", outcome: "改完重排了顺序", intensity: 0.9 }),
    ep({ episodeId: "ep-work", at: week.at(3), title: "把注入段压到两百字", userStance: "先按这个走", outcome: "预算落地", intensity: 0.6 }),
    ep({ episodeId: "ep-decide", at: week.at(5), kind: "decision", title: "拍板不做全量回灌", userStance: "不做全量回灌", intensity: 0.7 }),
  ]);
  await runSoulMaintenanceTick({ store, filter: TENANT, config: resolveSoulConfig({}) });
  const chapters = store.listSoulNarrativeChapters!(TENANT, { status: "active" });
  const target = chapters.find((c) => c.period_start === week.start);
  if (!target) throw new Error("夹具没造出周章");
  return { week, target };
}

describe("ADR-0039 巩固通道：回头重写一章", () => {
  it("成章：写一条重述章 + 一条提案 + 一条 created 账，重述行可注入", async () => {
    const store = makeStore();
    const { target } = await seedWeek(store);
    const now = new Date().toISOString();
    const seen: ConsolidateContext[] = [];
    const report = await runConsolidation({
      store,
      tenant: TENANT,
      tenantTag: tenantTagOf(TENANT),
      now,
      consolidate: async (ctx) => {
        seen.push(ctx);
        return REWRITE;
      },
    });
    expect(report.outcome).toBe("created");
    expect(report.code).toBe("ok");
    expect(report.proposals).toBe(1);

    // 判侧拿到的是「成章那一周 + 那周的 episode」，按时间升序、且不少于两条。
    expect(seen).toHaveLength(1);
    expect(seen[0].target.chapterId).toBe(target.chapter_id);
    expect(seen[0].episodes.length).toBeGreaterThanOrEqual(2);
    const times = seen[0].episodes.map((e) => String(e.at));
    expect(times).toEqual(times.slice().sort());

    // 重述章：旧周章被取代，新章带三个时点（被重述段 / 重述时刻 / 证据段）。
    const active = store.listSoulNarrativeChapters!(TENANT, { status: "active" });
    const retro = active.find((c) => c.chapter_id === report.chapterId)!;
    expect(retro).toBeTruthy();
    expect(String(retro.revision_kind)).toBe("retrospective_revision");
    expect(String(retro.supersedes_id)).toBe(String(target.chapter_id));
    expect(String(retro.retro_of_chapter_id)).toBe(String(target.chapter_id));
    expect(String(retro.evidence_window_start)).not.toBe("");
    expect(String(retro.evidence_window_end)).not.toBe("");
    expect(String(retro.consolidate_key)).not.toBe("");
    const superseded = store.listSoulNarrativeChapters!(TENANT, { status: "superseded" });
    expect(superseded.map((c) => String(c.chapter_id))).toContain(String(target.chapter_id));

    // 账本与提案。
    const runs = dbOf(store).prepare("SELECT * FROM soul_consolidate_run").all() as unknown as Array<Record<string, unknown>>;
    expect(runs).toHaveLength(1);
    expect(String(runs[0].outcome)).toBe("created");
    expect(String(runs[0].chapter_id)).toBe(String(retro.chapter_id));
    const props = dbOf(store).prepare("SELECT * FROM soul_self_model_proposal").all() as unknown as Array<Record<string, unknown>>;
    expect(props).toHaveLength(1);
    expect(String(props[0].status)).toBe("pending");
    expect(String(props[0].statement)).toContain("先给结论");

    // 注入行：三个时点齐、带证据条数、无结论词。
    const evidenceRows = store.listSoulNarrativeEvidence!(TENANT, String(retro.chapter_id));
    const evidenceIds = evidenceRows.map((row) => String(row.event_id));
    expect(evidenceIds.length).toBeGreaterThanOrEqual(2);
    const rendered = renderNarrativeLine(retro, evidenceIds);
    expect(rendered).toBeTruthy();
    expect(rendered!.text).toContain("重述，据 ");
    // 重述章必须有证据才注入（C2）：没人给它证据，这一行就不该出现。
    expect(narrativeInjectionLines([retro], { now })).toHaveLength(0);
    const lines = narrativeInjectionLines([retro], { now, evidenceIdsByChapter: new Map([[String(retro.chapter_id), evidenceIds]]) });
    expect(lines.length).toBe(1);
  });

  it("模型交不出合格重述：记 rejected、不写章，冷却到期后仍可重试成章", async () => {
    const store = makeStore();
    const { target } = await seedWeek(store);
    const now = new Date().toISOString();
    const rejected = await runConsolidation({
      store,
      tenant: TENANT,
      tenantTag: tenantTagOf(TENANT),
      now,
      consolidate: async () => null,
    });
    expect(rejected.outcome).toBe("skipped");
    expect(rejected.code).toBe("model_rejected");

    const active = store.listSoulNarrativeChapters!(TENANT, { status: "active" });
    expect(active.map((c) => String(c.chapter_id))).toEqual([String(target.chapter_id)]);
    const runs = dbOf(store).prepare("SELECT * FROM soul_consolidate_run").all() as unknown as Array<Record<string, unknown>>;
    expect(runs).toHaveLength(1);
    expect(String(runs[0].outcome)).toBe("rejected");
    expect(runs[0].chapter_id).toBeNull();

    // 30 天冷却当场生效：同一天再跑不再烧一次调用。
    const again = await runConsolidation({
      store,
      tenant: TENANT,
      tenantTag: tenantTagOf(TENANT),
      now: new Date(Date.parse(now) + 2 * DAY).toISOString(),
      consolidate: async () => REWRITE,
    });
    expect(again.code).toBe("cooldown");

    // 冷却到期、证据没变也不该被空壳行短路：成章。
    const later = new Date(Date.parse(now) + 40 * DAY).toISOString();
    const retry = await runConsolidation({ store, tenant: TENANT, tenantTag: tenantTagOf(TENANT), now: later, consolidate: async () => REWRITE });
    expect(retry.outcome).toBe("created");
    expect(retry.code).toBe("ok");
  });

  it("同一批证据的键已经记过账：冷却到期后判 duplicate，不再写第二条重述", async () => {
    const store = makeStore();
    const { target } = await seedWeek(store);
    const now = new Date().toISOString();
    const evidenceIds = store.listSoulNarrativeEvidence!(TENANT, String(target.chapter_id)).map((row) => String(row.event_id));
    const evidenceHash = consolidateEvidenceHash(evidenceIds, [
      { chapterId: String(target.chapter_id), version: Number(target.version ?? 1), hash: String(target.hash ?? "") },
    ]);
    const key = consolidateKeyOf({
      tenantTag: tenantTagOf(TENANT),
      windowStart: String(target.period_start),
      windowEnd: String(target.period_end),
      evidenceHash,
    });
    store.insertSoulConsolidateRun!(TENANT, {
      consolidate_key: key,
      target_chapter_id: String(target.chapter_id),
      window_start: String(target.period_start),
      window_end: String(target.period_end),
      evidence_hash: evidenceHash,
      evidence_ids_json: JSON.stringify(evidenceIds.slice().sort()),
      outcome: "created",
      chapter_id: "narr-prev",
      at: now,
    });

    // 冷却不挡这一条：把时间推到 40 天后，剩下的判据只有「这个键记过账」。
    const later = new Date(Date.parse(now) + 40 * DAY).toISOString();
    const second = await runConsolidation({ store, tenant: TENANT, tenantTag: tenantTagOf(TENANT), now: later, consolidate: async () => REWRITE });
    expect(second.outcome).toBe("duplicate");
    expect(second.code).toBe("duplicate");
    expect(second.chapterId).toBe("narr-prev");
    // 模型根本没被叫：账上一行（预置那条）+ 周章照旧 active。
    const runs = dbOf(store).prepare("SELECT * FROM soul_consolidate_run").all() as unknown as Array<Record<string, unknown>>;
    expect(runs).toHaveLength(1);
    const active = store.listSoulNarrativeChapters!(TENANT, { status: "active" });
    expect(active.map((c) => String(c.chapter_id))).toEqual([String(target.chapter_id)]);
  });

  it("并发下先占键：读面看不到（另一轮刚插）时，insert 抢不到也判 duplicate", async () => {
    const store = makeStore();
    const { target } = await seedWeek(store);
    const now = new Date().toISOString();
    const evidenceIds = store.listSoulNarrativeEvidence!(TENANT, String(target.chapter_id)).map((row) => String(row.event_id));
    const evidenceHash = consolidateEvidenceHash(evidenceIds, [
      { chapterId: String(target.chapter_id), version: Number(target.version ?? 1), hash: String(target.hash ?? "") },
    ]);
    const key = consolidateKeyOf({
      tenantTag: tenantTagOf(TENANT),
      windowStart: String(target.period_start),
      windowEnd: String(target.period_end),
      evidenceHash,
    });
    store.insertSoulConsolidateRun!(TENANT, {
      consolidate_key: key,
      target_chapter_id: String(target.chapter_id),
      window_start: String(target.period_start),
      window_end: String(target.period_end),
      evidence_hash: evidenceHash,
      evidence_ids_json: JSON.stringify(evidenceIds.slice().sort()),
      outcome: "created",
      chapter_id: "narr-race",
      at: now,
    });
    // 模拟「另一轮刚插进去、我的读面还是空的」：读面一律 null，写面仍是真库。
    const blind = {
      listSoulNarrativeChapters: store.listSoulNarrativeChapters!.bind(store),
      listSoulNarrativeEvidence: store.listSoulNarrativeEvidence!.bind(store),
      readSoulEpisodeIdsByIds: store.readSoulEpisodeIdsByIds!.bind(store),
      latestSoulConsolidateRunAt: store.latestSoulConsolidateRunAt!.bind(store),
      insertSoulConsolidateRun: store.insertSoulConsolidateRun!.bind(store),
      commitSoulNarrativeChapter: store.commitSoulNarrativeChapter!.bind(store),
      listSoulEpisodes: store.listSoulEpisodes!.bind(store),
      insertSoulSelfModelProposal: store.insertSoulSelfModelProposal!.bind(store),
      getSoulConsolidateRun: () => null,
    };
    const later = new Date(Date.parse(now) + 40 * DAY).toISOString();
    const report = await runConsolidation({
      store: blind,
      tenant: TENANT,
      tenantTag: tenantTagOf(TENANT),
      now: later,
      consolidate: async () => REWRITE,
    });
    expect(report.outcome).toBe("duplicate");
    expect(report.code).toBe("duplicate");
    // 一条重述都没写：抢不到键就不许落章。
    const active = store.listSoulNarrativeChapters!(TENANT, { status: "active" });
    expect(active.filter((c) => String(c.revision_kind) === "retrospective_revision")).toHaveLength(0);
  });

  it("没有可挑的章（库里没有周章）时安静跳过，不记任何账", async () => {
    const store = makeStore();
    const report = await runConsolidation({
      store,
      tenant: TENANT,
      tenantTag: tenantTagOf(TENANT),
      now: new Date().toISOString(),
      consolidate: async () => REWRITE,
    });
    expect(report).toEqual({ outcome: "skipped", code: "no_target" });
    const runs = dbOf(store).prepare("SELECT * FROM soul_consolidate_run").all() as unknown as Array<Record<string, unknown>>;
    expect(runs).toHaveLength(0);
  });

  it("重述章的证据少于两条时不进注入面（C2）", async () => {
    const store = makeStore();
    const { target } = await seedWeek(store);
    const row = {
      ...target,
      revision_kind: "retrospective_revision",
      evidence_window_start: target.period_start,
      evidence_window_end: target.period_end,
    } as unknown as Parameters<typeof retroLineText>[0];
    expect(retroLineText(row, 1)).toBeNull();
    expect(retroLineText(row, 2)).not.toBeNull();
  });
});