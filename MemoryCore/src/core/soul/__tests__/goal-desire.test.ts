/**
 * ADR-0041 的写侧：desire 从「有读面没写面」变成真的进 tick。
 *
 * 三条硬约定（对应用例）：
 *  - 派生：episode 原话过 I1–I8 就落一条 kind=desire 的 active 行（写），case A；
 *  - 升格：同一句已在承诺层记账（kind=commitment 同句）→ done，且账本留 desire-close 事件，case B；
 *  - 撤回：后来带撤回词、共享二字词的事件 → abandoned，case C；
 * 其余的 desire 不被时间以外的东西关掉（只有 60 天龄期让它闭嘴，那是读侧门）。
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../../store/sqlite.js";
import { runGoalMaintenance } from "../goals.js";
import type { SoulEpisode } from "../types.js";

const TENANT = { teamId: "t1", userId: "u1", agentId: "a1" };
const DAY_MS = 86_400_000;
const NOW = new Date().toISOString();

function atDaysAgo(n: number, hour = 3): string {
  const d = new Date(Date.now() - n * DAY_MS);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
}

function tmpDb(): string {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), "soul-desire-")), "vectors.db");
}

function makeStore(): VectorStore {
  const store = new VectorStore(tmpDb(), 0);
  const res = store.init();
  if (store.isDegraded()) throw new Error("临时库初始化降级（环境问题）：" + res.reason);
  return store;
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
    arousal: 0,
    intensity: 0.2,
    evidenceIds: ["m1"],
    sessionId: "s1",
    quote: null,
    affectSource: "none",
    ...partial,
  };
}

const DESIRE = "我想把门禁这块补完";

function desireRow(store: VectorStore) {
  return store.listSoulGoals!(TENANT, { kind: "desire", limit: 10 }).find((row) => row.title === DESIRE);
}

async function seedDesire(store: VectorStore, at: string): Promise<void> {
  await runGoalMaintenance({
    store,
    tenant: TENANT,
    episodes: [ep({ episodeId: "ep-desire", at, userStance: DESIRE })],
    now: NOW,
  });
}

describe("desire 写侧接进 tick（ADR-0041）", () => {
  it("A 派生：愿望句落一条 kind=desire 的 active 行", async () => {
    const store = makeStore();
    await seedDesire(store, atDaysAgo(3));
    const row = desireRow(store);
    expect(row).toBeTruthy();
    expect(row!.status).toBe("active");
    expect(row!.kind).toBe("desire");
    expect(String(row!.why)).toContain("一次推进");
  });

  it("B 升格：同一句已在承诺层记账就关成 done，并留 desire-close 事件", async () => {
    const store = makeStore();
    const at = atDaysAgo(3);
    await seedDesire(store, at);
    const before = desireRow(store)!;

    const created = store.upsertSoulGoal!(TENANT, {
      goal_id: "goal-commit-same",
      owner: "self",
      kind: "commitment",
      title: DESIRE,
      why: "",
      status: "active",
      priority: 0.5,
      progress: 0,
      due_at: null,
      parent_goal_id: null,
      source_event_id: null,
      success_criteria: "",
      blocked_reason: "",
      abandon_reason: "",
      valid_from: at,
      valid_to: null,
      confidence: 0.5,
      created_at: at,
      updated_at: at,
    } as never);
    expect(created.row.goal_id).toBe("goal-commit-same");

    const report = await runGoalMaintenance({
      store,
      tenant: TENANT,
      episodes: [ep({ episodeId: "ep-desire", at, userStance: DESIRE })],
      now: NOW,
    });
    expect(report.desireClosed ?? 0).toBeGreaterThanOrEqual(1);
    const after = desireRow(store)!;
    expect(after.status).toBe("done");
    expect(String(after.abandon_reason ?? "")).toBe("");

    const events = store.listSoulGoalEvents!(TENANT, { goalId: before.goal_id });
    expect(events.some((event) => String(event.event_id ?? "").startsWith("desire-close:"))).toBe(true);
  });

  it("C 撤回：后来带撤回词且同话题的事件把它关成 abandoned", async () => {
    const store = makeStore();
    await seedDesire(store, atDaysAgo(5));
    await runGoalMaintenance({
      store,
      tenant: TENANT,
      episodes: [
        ep({ episodeId: "ep-desire", at: atDaysAgo(5), userStance: DESIRE }),
        ep({ episodeId: "ep-retract", at: atDaysAgo(1), userStance: "算了，门禁这块不弄了" }),
      ],
      now: NOW,
    });
    expect(desireRow(store)!.status).toBe("abandoned");
  });

  it("D 没撤没升格：谁都不会把它关掉（只有时间能让它闭嘴）", async () => {
    const store = makeStore();
    await seedDesire(store, atDaysAgo(2));
    await runGoalMaintenance({
      store,
      tenant: TENANT,
      episodes: [ep({ episodeId: "ep-desire", at: atDaysAgo(2), userStance: DESIRE })],
      now: NOW,
    });
    expect(desireRow(store)!.status).toBe("active");
  });
});