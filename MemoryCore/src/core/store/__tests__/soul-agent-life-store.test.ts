/**
 * P2 她自己的生活（soul_agent_life）读写收口的契约测试。
 *
 * 守五条：
 *  1. 幂等：同一句话同一个 field 重放不新建第二行；created_at 不刷新，updated_at 会刷新；
 *  2. 同句不同栏是两件事：「我平常就爱吃白米饭」进 likes 与进 routine 是两个 id；
 *  3. 排序：likes → dislikes → routine 固定序，同栏 confidence 高→低（卡面三个模板位靠它稳定）；
 *  4. 退休：只改 status 不删行，退休后 active 读不到、retired 读得到；
 *  5. 租户：跨租户读不到、改不了、退休不了。
 *
 * 铁律：纯内存库（DatabaseSync(':memory:')），不碰 D:/TDB/data。
 */
import { describe, it, expect } from "vitest";
import { DatabaseSync } from "node:sqlite";

import { SOUL_EVENT_DDL } from "../soul-event-ddl.js";
import {
  listSoulAgentLife,
  retireSoulAgentLife,
  soulAgentLifeIdFor,
  upsertSoulAgentLife,
} from "../soul-agent-life-store.js";

const T = { teamId: "t1", userId: "u1", agentId: "a1" };
const OTHER = { teamId: "t1", userId: "u1", agentId: "a2" };
const T0 = "2026-11-24T09:00:00.000Z";
const T1 = "2026-11-24T10:00:00.000Z";

function freshDb(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  for (const stmt of SOUL_EVENT_DDL) db.exec(stmt);
  return db;
}

function life(field: "likes" | "dislikes" | "routine", statement: string, extra?: { confidence?: number; at?: string; evidence?: string[] }) {
  return {
    life_id: soulAgentLifeIdFor(field, statement),
    field,
    statement,
    confidence: extra?.confidence ?? 0.5,
    evidence_event_ids_json: JSON.stringify(extra?.evidence ?? ["ep-1"]),
    created_at: extra?.at ?? T0,
    updated_at: extra?.at ?? T0,
  };
}

describe("soul_agent_life 读写收口", () => {
  it("同一句话同 field 重放只一行：created_at 不动，confidence 与 updated_at 会更新", () => {
    const db = freshDb();
    const first = upsertSoulAgentLife(db, T, life("likes", "白米饭配热汤", { confidence: 0.5, at: T0 }));
    expect(first.statement).toBe("白米饭配热汤");
    expect(first.created_at).toBe(T0);

    const again = upsertSoulAgentLife(db, T, life("likes", "白米饭配热汤", { confidence: 0.8, at: T1, evidence: ["ep-1", "ep-2"] }));
    // 回读而不是回传入参：诞生时刻不能被「重新观察到」这件事改写。
    expect(again.created_at).toBe(T0);
    expect(again.updated_at).toBe(T1);
    expect(again.confidence).toBe(0.8);
    expect(JSON.parse(again.evidence_event_ids_json)).toEqual(["ep-1", "ep-2"]);

    const rows = listSoulAgentLife(db, T);
    expect(rows).toHaveLength(1);
  });

  it("同一句话在不同栏是两个 id（喜欢和「平常也吃」不是一件事）", () => {
    const db = freshDb();
    const asLike = soulAgentLifeIdFor("likes", "我平常就爱吃白米饭");
    const asRoutine = soulAgentLifeIdFor("routine", "我平常就爱吃白米饭");
    expect(asLike).not.toBe(asRoutine);

    upsertSoulAgentLife(db, T, life("likes", "我平常就爱吃白米饭"));
    upsertSoulAgentLife(db, T, life("routine", "我平常就爱吃白米饭"));
    expect(listSoulAgentLife(db, T)).toHaveLength(2);
  });

  it("规范化只抹空白与包裹标点：加个句号不算新的一句话", () => {
    const db = freshDb();
    upsertSoulAgentLife(db, T, { ...life("likes", "白米饭配热汤"), life_id: soulAgentLifeIdFor("likes", "白米饭配热汤") });
    upsertSoulAgentLife(db, T, { ...life("likes", "白米饭 配热汤。"), life_id: soulAgentLifeIdFor("likes", "白米饭 配热汤。") });
    expect(soulAgentLifeIdFor("likes", "白米饭配热汤")).toBe(soulAgentLifeIdFor("likes", "白米饭 配热汤。"));
    expect(listSoulAgentLife(db, T)).toHaveLength(1);
  });

  it("读面固定按 喜欢→受不了→平常 排，同栏 confidence 高→低", () => {
    const db = freshDb();
    upsertSoulAgentLife(db, T, life("routine", "周末睡到自然醒"));
    upsertSoulAgentLife(db, T, life("dislikes", "下雨天出门"));
    upsertSoulAgentLife(db, T, life("likes", "白米饭配热汤", { confidence: 0.5 }));
    upsertSoulAgentLife(db, T, life("likes", "追剧到半夜", { confidence: 0.9 }));

    const fields = listSoulAgentLife(db, T).map((r) => r.field);
    expect(fields).toEqual(["likes", "likes", "dislikes", "routine"]);
    // 同栏内低 confidence 的排在后面（卡面只印第一条）。
    expect(listSoulAgentLife(db, T)[0].statement).toBe("追剧到半夜");
  });

  it("退休只改 status 不删行：active 读不到，retired 读得到，且不跨租户", () => {
    const db = freshDb();
    const row = upsertSoulAgentLife(db, T, life("dislikes", "被催着做决定"));
    expect(retireSoulAgentLife(db, T, row.life_id, T1)).toBe(true);

    expect(listSoulAgentLife(db, T, { status: "active" })).toHaveLength(0);
    const retired = listSoulAgentLife(db, T, { status: "retired" });
    expect(retired).toHaveLength(1);
    expect(retired[0].status).toBe("retired");
    expect(retired[0].updated_at).toBe(T1);
    // 不删行：不带 status 的全量读面仍看得到它（账本要能回看「口味变过」）。
    expect(listSoulAgentLife(db, T)).toHaveLength(1);
  });

  it("租户隔离：别的 agent 看不到、退休不了同 id 的行", () => {
    const db = freshDb();
    const row = upsertSoulAgentLife(db, T, life("likes", "白米饭配热汤"));
    expect(listSoulAgentLife(db, OTHER)).toHaveLength(0);
    expect(retireSoulAgentLife(db, OTHER, row.life_id)).toBe(false);
    expect(listSoulAgentLife(db, T, { status: "active" })).toHaveLength(1);
  });

  it("读面的 limit 被夹在 1..2000：给 0 也至少返回 1 条而不是全空", () => {
    const db = freshDb();
    upsertSoulAgentLife(db, T, life("likes", "白米饭配热汤"));
    upsertSoulAgentLife(db, T, life("routine", "周末睡到自然醒"));
    expect(listSoulAgentLife(db, T, { limit: 0 })).toHaveLength(1);
    expect(listSoulAgentLife(db, T, { limit: 99999 })).toHaveLength(2);
  });

  it("按 field 过滤只返回那一栏", () => {
    const db = freshDb();
    upsertSoulAgentLife(db, T, life("likes", "白米饭配热汤"));
    upsertSoulAgentLife(db, T, life("dislikes", "被催着做决定"));
    const likes = listSoulAgentLife(db, T, { field: "likes" });
    expect(likes).toHaveLength(1);
    expect(likes[0].statement).toBe("白米饭配热汤");
  });
});
