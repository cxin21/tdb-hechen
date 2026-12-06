/**
 * 心境积分：按「读数是否已积过」增量，不按时间水位。
 *
 * ADR-0032 E6：心境的唯一进料源是自评读数（soul_emotions.phase = 'after'）。
 * worker 每 tick 只做两件事：把未打标的读数积分进心境，写库成功后再按 episodeId 打标。
 *
 * 两条不变式：
 *   1 同一条读数只积一次（打标后才算积过，写失败则下一轮重试）；
 *   2 迟到读数（at 早于上一次 tick 的处理时刻）必须照样积进去——判据是打标，不是时钟。
 */
import { describe, expect, it, vi } from "vitest";

import { runSoulMaintenance } from "../worker.js";
import { resolveSoulConfig } from "../types.js";
import type { IMemoryStore } from "../../store/types.js";

const TENANT = { teamId: "t1", userId: "u1", agentId: "a1" };

const T1 = "2026-11-07T10:00:00.000Z";
const T2 = "2026-11-07T11:00:00.000Z";
const T3 = "2026-11-07T12:00:00.000Z";

/** 一条自评读数：只带这条事实里真实存在的字段。 */
const reading = (id: string, at: string, valence: number, label = "恼火") => ({
  episodeId: `${id}#after`,
  at,
  object: "假绿",
  label,
  valence,
  arousal: 0.6,
  intensity: Math.abs(valence),
  agency: "self",
  templateVersion: "llm-self-appraisal-v1",
  appraisedAt: at,
  phase: "after" as const,
  turnId: id,
  evidenceQuote: "这处不对",
});

/** 最小 store：读数与打标都落内存，其余 absent 即跳过。 */
function makeStore(initial: Array<Record<string, unknown>>) {
  const rows = [...initial];
  let state: Record<string, unknown> | null = null;
  const integrated = new Set<string>();
  const store = {
    listSoulPersona: vi.fn(async () => []),
    commitSoulPersona: vi.fn(async () => ({ upserted: 0, ledgered: 0 })),
    readSoulState: vi.fn(async () => state),
    writeSoulState: vi.fn(async (_t: unknown, next: Record<string, unknown>) => {
      state = { ...next };
    }),
    listSoulLedger: vi.fn(async () => []),
    recentL0Messages: vi.fn(async () => []),
    commitSoulEpisodes: vi.fn(async () => ({ inserted: 0 })),
    listSoulEpisodes: vi.fn(async () => []),
    listSoulEmotionsForMood: vi.fn(async () => rows.filter((r) => !integrated.has(String(r.episodeId)))),
    listSoulEmotions: vi.fn(async () => rows.slice(-1)),
    markSoulEmotionsMoodIntegrated: vi.fn(async (_t: unknown, ids: string[]) => {
      let updated = 0;
      for (const id of ids) {
        if (integrated.has(id)) continue;
        integrated.add(id);
        updated += 1;
      }
      return { updated };
    }),
  } as unknown as IMemoryStore;
  return { store, rows, integrated, readState: () => state };
}

const CFG = resolveSoulConfig({});

function tick(store: IMemoryStore, now: string) {
  return runSoulMaintenance({
    store,
    tenant: TENANT,
    trigger: "lifecycle",
    config: { ...CFG },
    now,
  });
}

describe("心境积分：按读数打标增量", () => {
  it("2 条读数两轮 → 第一轮积 2、第二轮积 0（累计样本仍是 2）；补 1 条 → 第三轮积 3", async () => {
    const { store, rows, integrated, readState } = makeStore([
      reading("e1", "2026-11-07T08:00:00.000Z", -0.6),
      reading("e2", "2026-11-07T09:00:00.000Z", -0.5),
    ]);

    const r1 = await tick(store, T1);
    expect(r1.moodEpisodesIntegrated).toBe(2);
    expect(r1.mood?.written).toBe(true);
    const v1 = r1.mood?.mood.valence ?? 0;
    expect(v1).toBeLessThan(-0.1);
    expect(readState()?.sampleCount).toBe(2);
    // 打标落在读数行上（episodeId），而不是某个时间水位上。
    expect([...integrated].sort()).toEqual(["e1#after", "e2#after"]);

    // 第二轮：两条都已打标 → 一条不积，心境只能向基线回落。
    const r2 = await tick(store, T2);
    expect(r2.moodEpisodesIntegrated).toBe(0);
    expect(r2.mood?.mood.valence ?? 0).toBeGreaterThanOrEqual(v1);
    // 样本数是累计量，不随「这一轮没读数」清零（清零会让底子行读成「还没有形成可说的底子」）。
    expect(readState()?.sampleCount).toBe(2);

    // 补一条新读数：只有它被积进第三轮。
    rows.push(reading("e3", "2026-11-07T11:30:00.000Z", -0.9));
    const r3 = await tick(store, T3);
    expect(r3.moodEpisodesIntegrated).toBe(1);
    expect(readState()?.sampleCount).toBe(3);
    expect(integrated.has("e3#after")).toBe(true);
  });

  it("迟到读数照样积：at 早于上一次 tick 的处理时刻，也不再被永久跳过", async () => {
    const { store, rows, integrated } = makeStore([reading("new", "2026-11-07T09:50:00.000Z", -0.4)]);
    const r1 = await tick(store, T1);
    expect(r1.moodEpisodesIntegrated).toBe(1);

    // 模拟「上一 tick 之后才写进库的旧读数」：at 是 09:55，早于 T1(=10:00) 的处理时刻。
    rows.push(reading("late", "2026-11-07T09:55:00.000Z", -0.8));
    const r2 = await tick(store, T2);
    expect(r2.moodEpisodesIntegrated).toBe(1);
    expect(integrated.has("late#after")).toBe(true);

    // 再跑一轮：没有新读数，一条都不积。
    const r3 = await tick(store, T3);
    expect(r3.moodEpisodesIntegrated).toBe(0);
  });

  it("label 为空的读数照样积：标签由模型给，代码不因为「没有标签」丢样本", async () => {
    const { store, readState } = makeStore([
      { ...reading("e1", "2026-11-07T08:00:00.000Z", -0.6), label: "" },
      reading("e2", "2026-11-07T09:00:00.000Z", -0.4),
    ]);
    const r = await tick(store, T1);
    expect(r.moodEpisodesIntegrated).toBe(2);
    expect(readState()?.sampleCount).toBe(2);
  });

  it("写心境失败时不打标：下一轮还会重试这条读数", async () => {
    const { store, integrated } = makeStore([reading("e1", "2026-11-07T08:00:00.000Z", -0.6)]);
    const write = (store as unknown as { writeSoulState: ReturnType<typeof vi.fn> }).writeSoulState;
    write.mockRejectedValueOnce(new Error("disk full"));

    // 心境没写进去 → 记 0，且不打标（下一轮才会重试这条读数）。
    const r1 = await tick(store, T1);
    expect(r1.moodEpisodesIntegrated).toBe(0);
    expect(integrated.size).toBe(0);

    const r2 = await tick(store, T2);
    expect(r2.moodEpisodesIntegrated).toBe(1);
    expect(integrated.has("e1#after")).toBe(true);
  });
});
