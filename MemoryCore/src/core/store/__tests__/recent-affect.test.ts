/**
 * M1-S1（S-FEEL-1/IF-1）：recentAffectSignals 只读查询契约。
 *
 * 设计依据：DS-SOUL-EVOLUTION-001 §1.2/§7.1 + M1 实施计划 S1。
 *   - 数据源=l1_records.valence/arousal/occurred_at（既有列，零 schema 变更）
 *   - 租户三元组硬隔离（F18 同款）；valence IS NOT NULL 过滤
 *   - 样本窗 occurred_at ≥ now−windowHours（UTC ISO 字典序比较成立）；DESC 取 ≤maxSamples
 *   - 只读零写库；接口为可选签名（缺实现=调用侧静默省略基调行，宁缺毋滥）
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../sqlite.js";
import type { MemoryRecord } from "../../record/l1-writer.js";

function makeStore(name: string): { store: VectorStore; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `recent-affect-${name}-`));
  const dbPath = path.join(dir, "vectors.db");
  const store = new VectorStore(dbPath, 0);
  const initRes = store.init();
  if (store.isDegraded()) throw new Error(`临时库初始化降级（环境问题）：${JSON.stringify(initRes)}`);
  return { store, dir };
}

const T_A = { teamId: "t1", userId: "u1", agentId: "a1" };
const T_B = { teamId: "t1", userId: "u1", agentId: "a2" };

function mkRecord(id: string, occurredAt: string, valence: number | undefined, tenant: { teamId?: string; userId?: string; agentId?: string }, arousal?: number): MemoryRecord {
  return {
    id,
    content: `情感样本 ${id}`,
    type: "episodic",
    priority: 50,
    scene_name: "s",
    source_message_ids: [],
    metadata: {},
    timestamps: [occurredAt],
    createdAt: occurredAt,
    updatedAt: occurredAt,
    occurred_at: occurredAt,
    version: 1,
    sessionKey: "k",
    sessionId: "s-mood",
    valence,
    arousal,
    ...tenant,
  } as MemoryRecord;
}

const hoursAgoIso = (h: number): string => new Date(Date.now() - h * 3600e3).toISOString();

describe("M1-S1 recentAffectSignals（近期情感信号只读查询）", () => {
  it("① 租户三元组硬隔离：B agent 桶查不到 A agent 的情感样本（F18 同款）", () => {
    const { store, dir } = makeStore("tenant");
    try {
      store.upsertL1(mkRecord("ra-1", hoursAgoIso(1), 0.5, T_A, 0.5), undefined);
      store.upsertL1(mkRecord("ra-2", hoursAgoIso(2), -0.4, T_A, 0.3), undefined);
      const b = store.recentAffectSignals(T_B, { windowHours: 72, maxSamples: 20 });
      expect(b).toEqual([]);
      const a = store.recentAffectSignals(T_A, { windowHours: 72, maxSamples: 20 });
      expect(a).toHaveLength(2);
      expect(a.every((r) => typeof r.valence === "number" && r.occurred_at.length > 0)).toBe(true);
    } finally { try { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 无害 */ } }
  });

  it("② valence IS NOT NULL 过滤：NULL valence 行不进入样本（基调行宁缺毋滥）", () => {
    const { store, dir } = makeStore("null");
    try {
      store.upsertL1(mkRecord("rn-1", hoursAgoIso(1), 0.6, T_A, 0.4), undefined);
      store.upsertL1(mkRecord("rn-2", hoursAgoIso(2), 0.2, T_A, 0.4), undefined);
      store.upsertL1(mkRecord("rn-3", hoursAgoIso(3), 0.9, T_A, 0.4), undefined);
      store.getRawDb().prepare("UPDATE l1_records SET valence=NULL WHERE record_id='rn-3'").run();
      const rows = store.recentAffectSignals(T_A, { windowHours: 72, maxSamples: 20 });
      expect(rows.map((r) => r.occurred_at).length).toBe(2);
      expect(rows.every((r) => r.valence !== null && r.valence !== undefined)).toBe(true);
    } finally { try { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 无害 */ } }
  });

  it("③ LIMIT 与排序：maxSamples 截断且 occurred_at DESC（最新在前）", () => {
    const { store, dir } = makeStore("limit");
    try {
      for (let i = 1; i <= 5; i++) store.upsertL1(mkRecord(`rl-${i}`, hoursAgoIso(i), 0.1 * i, T_A, 0.5), undefined);
      const rows = store.recentAffectSignals(T_A, { windowHours: 72, maxSamples: 3 });
      expect(rows).toHaveLength(3);
      const times = rows.map((r) => r.occurred_at);
      expect([...times].sort().reverse()).toEqual(times);
      expect(rows[0].valence).toBeCloseTo(0.1, 5); // 最近 1h 前的样本
    } finally { try { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 无害 */ } }
  });

  it("④ 样本窗：windowHours 之外的旧样本排除", () => {
    const { store, dir } = makeStore("window");
    try {
      store.upsertL1(mkRecord("rw-in", hoursAgoIso(0.5), 0.5, T_A, 0.5), undefined);
      store.upsertL1(mkRecord("rw-out", hoursAgoIso(5), 0.9, T_A, 0.5), undefined);
      const rows = store.recentAffectSignals(T_A, { windowHours: 1, maxSamples: 20 });
      expect(rows).toHaveLength(1);
      expect(rows[0].valence).toBeCloseTo(0.5, 5);
    } finally { try { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 无害 */ } }
  });

  it("⑤ 全 NULL valence 租户返回 []（降级路径=基调行静默省略）", () => {
    const { store, dir } = makeStore("allnull");
    try {
      store.upsertL1(mkRecord("ra-n1", hoursAgoIso(1), 0.3, T_A, 0.5), undefined);
      store.getRawDb().prepare("UPDATE l1_records SET valence=NULL").run();
      const rows = store.recentAffectSignals(T_A, { windowHours: 72, maxSamples: 20 });
      expect(rows).toEqual([]);
    } finally { try { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 无害 */ } }
  });
});

describe("A2r6 recentAffectSignals 水位增量（created_time 主键 + record_id 拆并列）", () => {
  const setCreated = (store: VectorStore, ids: string[], createdTime: string | null): void => {
    const sql = createdTime === null
      ? `UPDATE l1_records SET created_time=NULL WHERE record_id IN (${ids.map(() => "?").join(",")})`
      : `UPDATE l1_records SET created_time=? WHERE record_id IN (${ids.map(() => "?").join(",")})`;
    store.getRawDb().prepare(sql).run(...(createdTime === null ? ids : [createdTime, ...ids]));
  };

  it("⑥ 有水位时按 created_time 增量取，不被 maxSamples 截断，也不把窗口内已消费的行捞回来", () => {
    const { store, dir } = makeStore("watermark");
    try {
      for (let i = 1; i <= 5; i++) store.upsertL1(mkRecord(`rwm-${i}`, hoursAgoIso(i), 0.1 * i, T_A, 0.5), undefined);
      setCreated(store, ["rwm-4", "rwm-5"], "2026-01-01T00:00:00.000Z");
      setCreated(store, ["rwm-1", "rwm-2", "rwm-3"], "2026-01-02T00:00:00.000Z");
      // maxSamples=1 只限制「窗口语义」那一次取数；水位那次走 WATERMARK_HARD_CAP，三条都要回来
      const rows = store.recentAffectSignals(T_A, {
        windowHours: 72,
        maxSamples: 1,
        afterCreatedTime: "2026-01-01T12:00:00.000Z",
        afterRecordId: null,
      });
      expect(rows.map((r) => r.record_id).sort()).toEqual(["rwm-1", "rwm-2", "rwm-3"]);
      expect(rows.every((r) => r.created_time === "2026-01-02T00:00:00.000Z")).toBe(true);
    } finally { try { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 无害 */ } }
  });

  it("⑦ 同一 created_time 的并列组用 record_id 拆开：不会因为整组被消费而永久跳过剩下的行", () => {
    const { store, dir } = makeStore("tie");
    try {
      for (const id of ["rt-1", "rt-2", "rt-3"]) store.upsertL1(mkRecord(id, hoursAgoIso(1), 0.2, T_A, 0.5), undefined);
      setCreated(store, ["rt-1", "rt-2", "rt-3"], "2026-02-01T00:00:00.000Z");
      // 已消费到 rt-2：同刻里只剩 rt-3（record_id > rt-2）
      const rows = store.recentAffectSignals(T_A, {
        windowHours: 72,
        maxSamples: 20,
        afterCreatedTime: "2026-02-01T00:00:00.000Z",
        afterRecordId: "rt-2",
      });
      expect(rows.map((r) => r.record_id)).toEqual(["rt-3"]);
    } finally { try { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 无害 */ } }
  });

  it("⑧ 补录行：occurred_at 早于窗口、created_time 晚于水位，仍然被捞到（迟录不再永久出局）", () => {
    const { store, dir } = makeStore("late");
    try {
      store.upsertL1(mkRecord("rl-old", hoursAgoIso(100), -0.7, T_A, 0.5), undefined);
      setCreated(store, ["rl-old"], "2026-03-01T00:00:00.000Z");
      const rows = store.recentAffectSignals(T_A, {
        windowHours: 72,
        maxSamples: 20,
        afterCreatedTime: "2026-02-01T00:00:00.000Z",
        afterRecordId: null,
      });
      expect(rows.map((r) => r.record_id)).toEqual(["rl-old"]);
    } finally { try { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 无害 */ } }
  });

  it("⑨ created_time 为 NULL 的旧行按 occurred_at 兜底：窗口内的能取到，窗口外的仍排除", () => {
    const { store, dir } = makeStore("nullcreated");
    try {
      store.upsertL1(mkRecord("rn-in", hoursAgoIso(1), 0.3, T_A, 0.5), undefined);
      store.upsertL1(mkRecord("rn-out", hoursAgoIso(200), 0.9, T_A, 0.5), undefined);
      setCreated(store, ["rn-in", "rn-out"], null);
      const rows = store.recentAffectSignals(T_A, {
        windowHours: 72,
        maxSamples: 20,
        afterCreatedTime: "2026-04-01T00:00:00.000Z",
        afterRecordId: null,
      });
      expect(rows.map((r) => r.record_id)).toEqual(["rn-in"]);
    } finally { try { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 无害 */ } }
  });

  it("⑩ 没有水位时退回窗口语义（首轮/旧库路径不变）", () => {
    const { store, dir } = makeStore("nowatermark");
    try {
      for (let i = 1; i <= 3; i++) store.upsertL1(mkRecord(`rnw-${i}`, hoursAgoIso(i), 0.1 * i, T_A, 0.5), undefined);
      const rows = store.recentAffectSignals(T_A, { windowHours: 72, maxSamples: 2 });
      expect(rows).toHaveLength(2);
      expect(rows[0].record_id).toBe("rnw-1");
    } finally { try { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 无害 */ } }
  });

  it("⑪ A16：metadata_json.subject 一起取出来（情绪对象首选它），脏 JSON 不炸查询", () => {
    // L1 摘要正文是从用户视角写的整句，首句切出来是「用户（老何）情绪低落」——
    // 描述他的状态，不是「什么事让我这样」。metadata_json.subject 是入库时压好的话题，
    // 必须跟着信号一起出来，否则 emotionFromSignal 只能退回切正文。
    const { store, dir } = makeStore("subject");
    try {
      const good = { ...mkRecord("rs-1", hoursAgoIso(1), 0.7, T_A, 0.4), metadata: { subject: "周末陪伴约定" } };
      const none = mkRecord("rs-2", hoursAgoIso(2), 0.2, T_A, 0.3);
      store.upsertL1(good as never, undefined);
      store.upsertL1(none, undefined);
      // 历史坏行：metadata_json 非 JSON（写面直接改库模拟，upsert 不接受这种残值）。
      const bad = { ...mkRecord("rs-3", hoursAgoIso(3), -0.5, T_A, 0.3), metadata: { subject: "会议焦虑" } };
      store.upsertL1(bad as never, undefined);
      (store as unknown as { db: { prepare: (s: string) => { run: (...a: unknown[]) => unknown } } }).db
        .prepare("UPDATE l1_records SET metadata_json = '{broken' WHERE record_id = ?")
        .run("rs-3");

      const rows = store.recentAffectSignals(T_A, { windowHours: 72, maxSamples: 20 });
      const byId = new Map(rows.map((r) => [r.record_id, r]));
      expect(byId.get("rs-1")?.subject).toBe("周末陪伴约定");
      // 没有 subject 的老行给 null，不是空串——调用侧靠这个区分「没这回事」与「取到空」。
      expect(byId.get("rs-2")?.subject ?? null).toBe(null);
      // 脏 JSON 走 CASE WHEN json_valid → NULL，不抛、也不把整批行吞掉。
      expect(byId.get("rs-3")?.subject ?? null).toBe(null);
      expect(rows).toHaveLength(3);
    } finally { try { store.close(); fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 无害 */ } }
  });
});
