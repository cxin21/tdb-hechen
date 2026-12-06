/**
 * 读数按租户隔离（替代旧的「L1 信号水位按租户分开」）。
 *
 * 旧缺陷（生产只读 SQL，2026-11-23T05:07Z）：补丁把水位写成全库一份 key，
 * 一个 agent 消费掉的信号让另外四个租户永久判成「已消费」，心境再也不吸收自己的信号。
 *
 * ADR-0032 E6 之后进料换成 soul_emotions(phase=after) + mood_integrated_at 打标：
 * 租户隔离由查询与打标本身承担，不再有跨租户共享的游标。两条不变式：
 *   1 一个租户积过的读数，不能让另一个租户看不见；
 *   2 打标只作用于本租户的行（键是 episodeId，写库时带租户）。
 */
import { describe, expect, it, vi } from "vitest";

import { runSoulMaintenance } from "../worker.js";
import { resolveSoulConfig } from "../types.js";
import type { IMemoryStore } from "../../store/types.js";

const TENANT_A = { teamId: "t1", userId: "uA", agentId: "aA" };
const TENANT_B = { teamId: "t1", userId: "uB", agentId: "aB" };

const NOW = "2026-11-07T12:00:00.000Z";

const tenantKey = (t: { teamId: string; userId: string; agentId: string }) => `${t.teamId}:${t.userId}:${t.agentId}`;

const reading = (id: string, at: string) => ({
  episodeId: `${id}#after`,
  at,
  object: "假绿",
  label: "不安",
  valence: -0.6,
  arousal: 0.6,
  intensity: 0.6,
  agency: "self",
  templateVersion: "llm-self-appraisal-v1",
  appraisedAt: at,
  phase: "after" as const,
  turnId: id,
  evidenceQuote: "又把参数传错位置",
});

/** 最小 store：读数与 soul_state 都按租户分桶。 */
function makeStore(rows: Array<ReturnType<typeof reading>>) {
  const integrated = new Map<string, Set<string>>();
  const states = new Map<string, Record<string, unknown>>();
  const marks: Array<{ tenant: string; ids: string[] }> = [];
  const buckets = new Map<string, Array<ReturnType<typeof reading>>>([
    [tenantKey(TENANT_A), rows.map((r) => ({ ...r }))],
    [tenantKey(TENANT_B), rows.map((r) => ({ ...r }))],
  ]);
  const store = {
    listSoulPersona: vi.fn(async () => []),
    commitSoulPersona: vi.fn(async () => ({ upserted: 0, ledgered: 0 })),
    readSoulState: vi.fn(async (t: typeof TENANT_A) => states.get(tenantKey(t)) ?? null),
    writeSoulState: vi.fn(async (t: typeof TENANT_A, next: Record<string, unknown>) => {
      states.set(tenantKey(t), { ...next });
    }),
    listSoulLedger: vi.fn(async () => []),
    recentL0Messages: vi.fn(async () => []),
    commitSoulEpisodes: vi.fn(async () => ({ inserted: 0 })),
    listSoulEpisodes: vi.fn(async () => []),
    listSoulEmotionsForMood: vi.fn(async (t: typeof TENANT_A) => {
      const key = tenantKey(t);
      const seen = integrated.get(key) ?? new Set<string>();
      return (buckets.get(key) ?? []).filter((r) => !seen.has(r.episodeId));
    }),
    listSoulEmotions: vi.fn(async (t: typeof TENANT_A) => (buckets.get(tenantKey(t)) ?? []).slice(-1)),
    markSoulEmotionsMoodIntegrated: vi.fn(async (t: typeof TENANT_A, ids: string[]) => {
      const key = tenantKey(t);
      marks.push({ tenant: key, ids: [...ids] });
      const seen = integrated.get(key) ?? new Set<string>();
      for (const id of ids) seen.add(id);
      integrated.set(key, seen);
      return { updated: ids.length };
    }),
  } as unknown as IMemoryStore;
  const readState = (t: typeof TENANT_A) => states.get(tenantKey(t)) ?? null;
  return { store, integrated, marks, readState };
}

const CFG = resolveSoulConfig({});

function tick(store: IMemoryStore, tenant: typeof TENANT_A, now: string) {
  return runSoulMaintenance({
    store,
    tenant,
    trigger: "lifecycle",
    config: { ...CFG },
    now,
  });
}

describe("读数按租户隔离", () => {
  it("A 积过的读数不会挡住 B：两个租户各积各的", async () => {
    const { store, marks, readState } = makeStore([
      reading("r1", "2026-11-07T09:00:00.000Z"),
      reading("r2", "2026-11-07T10:00:00.000Z"),
    ]);

    const ra = await tick(store, TENANT_A, NOW);
    expect(ra.mood?.written).toBe(true);
    expect(readState(TENANT_A)?.sampleCount).toBe(2);

    // B 是另一个租户。旧实现读全库共享的水位：B 看到 A 的游标，两条全判「已消费」，样本停在 0。
    const rb = await tick(store, TENANT_B, NOW);
    expect(rb.mood?.written).toBe(true);
    expect(readState(TENANT_B)?.sampleCount).toBe(2);

    // 打标各记各的租户，没有跨租户共享的键。
    expect(marks.map((m) => m.tenant)).toEqual(["t1:uA:aA", "t1:uB:aB"]);
  });

  it("打标只作用于本租户读到的行：不会把别的租户的读数标记成已积", async () => {
    const { store, integrated } = makeStore([reading("r1", "2026-11-07T10:00:00.000Z")]);
    await tick(store, TENANT_A, NOW);
    expect(integrated.get("t1:uA:aA")?.has("r1#after")).toBe(true);
    expect(integrated.get("t1:uB:aB")).toBeUndefined();
  });
});
