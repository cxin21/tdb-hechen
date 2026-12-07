/**
 * P0-③ 写侧衰减接线验收：worker 在每次写之前把上一份 state 按
 * (now - prevTrait.updatedAt) 向 seedState 衰减，再叠加本轮漂移写回；
 * 静默期（无漂移、无种子变更）只要时间项真的改了值也要回写一次。
 *
 * 这些用例只打 worker 的接线，不重算 trait-homeostasis 的算法（那个文件有独立单测）。
 * 判据全部落在「库里的值」与「写了几次」两个可核对的事实上。
 */
import { describe, expect, it, vi } from "vitest";

import { runSoulMaintenance } from "../worker.js";
import { resolveSoulConfig } from "../types.js";
import { SEED_LABELS, emptyAxisVector, seedStateFromSeeds } from "../traits.js";
import { decayTraitsTowardSeed } from "../trait-homeostasis.js";
import { driftTraits, type TraitLabelRow } from "../trait-drift.js";
import type { IMemoryStore } from "../../store/types.js";

const TENANT = { teamId: "t1", userId: "u1", agentId: "a1" };
const NOW = "2026-12-07T00:00:00.000Z";
/** NOW 往前 60 天：恰好一个半衰期，因子 = 0.5。 */
const SIXTY_DAYS_AGO = "2026-10-08T00:00:00.000Z";
/** 1 秒前：因子 0.9999998，4 位小数下值不变（用来证明回写不churn）。 */
const ONE_SECOND_AGO = "2026-12-06T23:59:59.000Z";

function makeStore(opts: { prevTrait?: unknown; l0?: unknown[] } = {}) {
  const writes: Array<{ state: Record<string, number>; seedState?: Record<string, number> }> = [];
  const traitCommits: TraitLabelRow[][] = [];
  const store = {
    listSoulPersona: vi.fn(async () => []),
    commitSoulPersona: vi.fn(async () => ({ upserted: 0, ledgered: 0 })),
    readSoulState: vi.fn(async () => null),
    writeSoulState: vi.fn(async () => undefined),
    recentAffectSignals: vi.fn(async () => []),
    listSoulLedger: vi.fn(async () => []),
    commitSoulEpisodes: vi.fn(async () => ({ inserted: 0 })),
    listSoulEpisodes: vi.fn(async () => []),
    recentL0Messages: vi.fn(async () =>
      (opts.l0 as never[]) ?? [
        {
          record_id: "l0-1",
          session_id: "s1",
          role: "user",
          message_text: "没跑就说绿，这是假绿",
          recorded_at: "2026-11-07T08:00:00.000Z",
        },
        {
          record_id: "l0-2",
          session_id: "s1",
          role: "assistant",
          message_text: "我认领，直接重跑补齐证据",
          recorded_at: "2026-11-07T08:01:00.000Z",
        },
      ],
    ),
    readSoulTraitState: vi.fn(async () => opts.prevTrait ?? null),
    writeSoulTraitState: vi.fn(
      async (_t: unknown, input: { state: Record<string, number>; seedState?: Record<string, number> }) => {
        writes.push({ state: { ...input.state }, ...(input.seedState ? { seedState: { ...input.seedState } } : {}) });
      },
    ),
    listSoulTraitLabels: vi.fn(async () => [] as TraitLabelRow[]),
    commitSoulTraitLabels: vi.fn(async (_t: unknown, rows: TraitLabelRow[]) => {
      traitCommits.push(rows);
      return { upserted: rows.length };
    }),
    bumpSoulGateStats: vi.fn(async () => ({ bumped: 0 })),
  } as unknown as IMemoryStore;
  return { store, writes, traitCommits };
}

const run = (store: IMemoryStore, extra: Record<string, unknown> = {}) =>
  runSoulMaintenance({
    store,
    tenant: TENANT,
    trigger: "lifecycle",
    config: { ...resolveSoulConfig({}) },
    now: NOW,
    ...extra,
  } as never);

describe("P0-③ 写侧衰减接线（trait homeostasis）", () => {
  it("a) 距上次写入 60 天、本轮零漂移 → 落库值为 seed+(prev-seed)*0.5，并确实回写一次", async () => {
    const seed = emptyAxisVector();
    const prev = { ...emptyAxisVector(), rigor: 0.4, warmth: -0.2 };
    const { store, writes } = makeStore({
      prevTrait: { state: prev, seedState: seed, updatedAt: SIXTY_DAYS_AGO },
      l0: [],
    });
    const rep = await run(store);

    expect(writes).toHaveLength(1);
    // seed 全 0：0 + (0.4 - 0) * 0.5 = 0.2；-0.2 * 0.5 = -0.1
    expect(writes[0].state.rigor).toBeCloseTo(0.2, 4);
    expect(writes[0].state.warmth).toBeCloseTo(-0.1, 4);
    expect(rep.traitHomeostasis?.applied).toBe(true);
    expect(rep.traitHomeostasis?.factor).toBeCloseTo(0.5, 4);
    expect(rep.traitHomeostasis?.elapsedDays).toBeCloseTo(60, 4);
    expect(rep.traitHomeostasis?.written).toBe(true);
    // 回写刷新锚点：这一份值已经含了这 60 天的衰减，不能被下一个 tick 再乘一次。
    expect(rep.seedState?.written).toBe(true);
  });

  it("b) 距上次写入 0 天、零漂移 → 不落库，applied=false", async () => {
    const { store, writes } = makeStore({
      prevTrait: {
        state: { ...emptyAxisVector(), rigor: 0.4 },
        seedState: emptyAxisVector(),
        updatedAt: NOW,
      },
      l0: [],
    });
    const rep = await run(store);

    expect(writes).toHaveLength(0);
    expect(rep.traitHomeostasis?.applied).toBe(false);
    expect(rep.traitHomeostasis?.factor).toBe(1);
    expect(rep.traitHomeostasis?.written).toBeUndefined();
  });

  it("c) 60 天 + 本轮有漂移 → 先衰减再漂移，且只写一次（不是衰减一次、漂移再一次）", async () => {
    const seed = emptyAxisVector();
    const prev = { ...emptyAxisVector(), rigor: 0.4 };
    const { store, writes } = makeStore({
      prevTrait: { state: prev, seedState: seed, updatedAt: SIXTY_DAYS_AGO },
    });
    const seen: string[] = [];
    const judge = vi.fn(async (episodes: Array<{ episodeId: string }>) => {
      seen.push(...episodes.map((e) => e.episodeId));
      return {
        invalid: 0,
        votes: [
          { episodeId: episodes[0].episodeId, axis: "rigor" as const, delta: 1 },
          { episodeId: episodes[0].episodeId, axis: "rigor" as const, delta: 1 },
        ],
        labelProposals: [],
      };
    });
    const rep = await run(store, { traitJudge: judge });

    expect(writes).toHaveLength(1);
    // 独立算一遍：decay(prev) 之后再 drift，两步复算必须与 worker 落库值一致。
    const decayed = decayTraitsTowardSeed(prev, seed, { now: NOW, updatedAt: SIXTY_DAYS_AGO });
    expect(decayed.applied).toBe(true);
    const expected = driftTraits(decayed.state, [
      { episodeId: seen[0], axis: "rigor", delta: 1 },
      { episodeId: seen[0], axis: "rigor", delta: 1 },
    ], { newEpisodeIds: seen });
    expect(expected.changed).toBe(true);
    expect(writes[0].state.rigor).toBeCloseTo(expected.state.rigor, 4);
    // 若只衰减没叠加漂移，值会停在 0.2；漂移必须叠在衰减后的 0.2 上，而不是原始 0.4 上。
    expect(writes[0].state.rigor).toBeGreaterThan(0.2);
    expect(rep.trait?.changed).toBe(true);
    expect(rep.traitHomeostasis?.written).toBeUndefined();
  });

  it("d) prevTrait 为 null（新租户）→ 不衰减、不额外写，state 从 seedState 出发", async () => {
    const { store, writes } = makeStore({ prevTrait: null, l0: [] });
    const seedState = seedStateFromSeeds([{ label: "严谨", weight: 0.6 } as never]);
    const rep = await run(store, { readAgentProfile: async () => ({ traits: [{ label: "严谨", weight: 0.6 }] }) });

    expect(rep.traitHomeostasis?.applied).toBe(false);
    expect(rep.traitHomeostasis?.written).toBeUndefined();
    // 只有既有「首轮把种子落库」的那一次写，没有额外的衰减回写。
    expect(writes).toHaveLength(1);
    expect(writes[0].state).toEqual(seedState);
  });

  it("e) updatedAt 缺失/不可解析 → applied=false、不改值、不写库", async () => {
    const state = { ...emptyAxisVector(), rigor: 0.4 };
    const { store, writes } = makeStore({
      prevTrait: { state, seedState: emptyAxisVector(), updatedAt: "not-a-date" },
      l0: [],
    });
    const rep = await run(store);

    expect(writes).toHaveLength(0);
    expect(rep.traitHomeostasis?.applied).toBe(false);
    expect(rep.traitHomeostasis?.factor).toBe(1);
    expect(rep.traitHomeostasis?.elapsedDays).toBe(0);
    // 值原样保留：宁可不动，也不拿坏时间戳瞎猜。
    expect(rep.trait?.stateL1).toBeCloseTo(0.4, 4);
  });

  it("f) elapsed 只有 1 秒 → applied=true 但 4 位小数下值没变，不触发回写（不 churn）", async () => {
    const { store, writes } = makeStore({
      prevTrait: {
        state: { ...emptyAxisVector(), rigor: 0.4 },
        seedState: emptyAxisVector(),
        updatedAt: ONE_SECOND_AGO,
      },
      l0: [],
    });
    const rep = await run(store);

    expect(rep.traitHomeostasis?.applied).toBe(true);
    expect(rep.traitHomeostasis?.elapsedDays).toBeGreaterThan(0);
    expect(writes).toHaveLength(0);
    expect(rep.traitHomeostasis?.written).toBeUndefined();
  });
});
