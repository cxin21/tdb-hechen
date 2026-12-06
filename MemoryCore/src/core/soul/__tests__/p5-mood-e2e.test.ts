/**
 * P5 端到端（真实临时库 + 真实 worker 路径，ADR-0032）：
 *   自评读数（soul_emotions.phase='after'）→ soul_mood_state 一行 + soul_mood_events 账本（appraisal / decay）
 *   → 三天后（注入 now）心境按 48h 半衰期衰减，召回符号跟着走。
 *
 * worker 不再从 episode 造情绪、也不写情绪行：读数由 POST /v3/soul/turn 的自评路径落库（LLM 读数），
 * worker 只把它们积进心境、然后打 mood_integrated_at。这里直接落读数行来驱动同一条下游链路，
 * 因此断言的是「心境怎么随读数走」，不是「规则链怎么把 episode 判成标签」。
 *
 * 时钟只从注入的 now 来：这里不读真实时间、不 sleep，
 * 否则「三天后衰减一半」就成了一条靠等待的断言。
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../../store/sqlite.js";
import { runSoulMaintenanceTick } from "../../lifecycle/lifecycle-scheduler.js";
import { runSoulMaintenance } from "../worker.js";
import { moodSignAt } from "../emotion.js";
import { moodSignalOf } from "../../tools/recall-signals.js";
import { resolveSoulConfig, type SoulEmotionRecord } from "../types.js";
import { assembleSoulTurn } from "../card-service.js";

const TENANT = { teamId: "t1", userId: "u1", agentId: "a1" };

function tmpDb(): string {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), "soul-mood-e2e-")), "vectors.db");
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

type Seed = { id: string; at: string; object?: string; label?: string; valence: number; arousal: number };

/** 一条 after 读数：id 用 turnId，episode_id 按自评写路径的口径带 #after 后缀。 */
function reading(s: Seed): SoulEmotionRecord {
  return {
    episodeId: s.id + "#after",
    at: s.at,
    object: s.object ?? "",
    label: s.label ?? (s.valence < 0 ? "恼火" : "踏实"),
    valence: s.valence,
    arousal: s.arousal,
    intensity: Math.abs(s.valence),
    agency: "self",
    templateVersion: "llm-self-appraisal-v1",
    appraisedAt: s.at,
    phase: "after",
    turnId: s.id,
    evidenceQuote: "原话",
  };
}

function seed(store: VectorStore, rows: Seed[]): { inserted: number } {
  return store.commitSoulEmotions(TENANT, rows.map(reading));
}

type Row = Record<string, unknown>;

function moodStateRow(db: ReturnType<typeof dbOf>): Row | undefined {
  return db
    .prepare("SELECT * FROM soul_mood_state WHERE team_id = ? AND user_id = ? AND agent_id = ?")
    .get("t1", "u1", "a1") as Row | undefined;
}

function moodEvents(db: ReturnType<typeof dbOf>): Row[] {
  return db
    .prepare("SELECT * FROM soul_mood_events ORDER BY at ASC, id ASC")
    .all() as unknown as Row[];
}

function readingRows(db: ReturnType<typeof dbOf>): Row[] {
  return db
    .prepare("SELECT episode_id, turn_id, phase, label, valence, template_version FROM soul_emotions ORDER BY episode_id")
    .all() as unknown as Row[];
}

describe("P5 端到端：读数落位 → 心境账本 → 衰减", () => {
  it("一次 tick 把三条读数积成心境，三天后按半衰期衰减一半", async () => {
    const store = makeStore();
    const db = dbOf(store);
    seed(store, [
      { id: "r-recall", at: "2026-11-09T22:00:00.000Z", object: "召回链路", label: "不安", valence: -0.15, arousal: 0.5 },
      { id: "r-overdue", at: "2026-11-09T22:30:00.000Z", object: "", label: "愧疚", valence: -0.3, arousal: 0.6 },
      { id: "r-repaired", at: "2026-11-09T23:00:00.000Z", object: "插件工具事件采集", label: "不安", valence: -0.2, arousal: 0.5 },
    ]);

    const NOW1 = "2026-11-10T00:00:00.000Z";
    const first = await runSoulMaintenance({
      store,
      tenant: TENANT,
      now: NOW1,
      config: resolveSoulConfig({}),
      trigger: "manual",
      llmCallBudget: 0,
    });
    expect(first.mood?.written).toBe(true);

    // —— 心境：一行当前态，带 48h 半衰期与原因读数 id ——
    const state1 = moodStateRow(db);
    expect(state1).toBeDefined();
    const FIRST_BASELINE = Number(
      (db.prepare("SELECT baseline_valence FROM soul_state").get() as { baseline_valence: number | null } | undefined)
        ?.baseline_valence ?? 0,
    );
    expect(Number(state1!.half_life_hours)).toBe(48);
    expect(typeof state1!.label).toBe("string");
    expect(String(state1!.label).length).toBeGreaterThan(0);
    const cause1 = JSON.parse(String(state1!.cause_event_ids_json ?? "[]")) as string[];
    expect(cause1).toEqual(expect.arrayContaining(["r-recall#after", "r-overdue#after", "r-repaired#after"]));

    // —— 账本：一条 appraisal，原因指回读数 ——
    const events1 = moodEvents(db);
    const appraisals = events1.filter((e) => e.kind === "appraisal");
    expect(appraisals).toHaveLength(1);
    const appraisalCause = JSON.parse(String(appraisals[0].cause_event_ids_json ?? "[]")) as string[];
    expect(appraisalCause).toHaveLength(3);
    expect(String(appraisals[0].note)).toContain("自评");

    // —— worker 不写情绪行：库里只有 seed 写入的那三行，没有 +reappraise（重评已按 ADR-0031 D5 删除）——
    const rows1 = readingRows(db);
    expect(rows1).toHaveLength(3);
    expect(rows1.every((r) => r.phase === "after")).toBe(true);
    expect(rows1.some((r) => String(r.template_version).includes("+reappraise"))).toBe(false);

    // —— 同一时刻再跑一遍：账本不翻倍、读数不重复 ——
    const beforeRepeat = { events: moodEvents(db).length, readings: readingRows(db).length };
    await runSoulMaintenance({
      store,
      tenant: TENANT,
      now: NOW1,
      config: resolveSoulConfig({}),
      trigger: "manual",
      llmCallBudget: 0,
    });
    expect(moodEvents(db).length).toBe(beforeRepeat.events);
    expect(readingRows(db).length).toBe(beforeRepeat.readings);

    // —— 三天后（注入 now = updated_at + 72h）按 48h 半衰期衰减（1.5 个半衰期）——
    const updatedAt = String(state1!.updated_at);
    const threeDaysLater = new Date(Date.parse(updatedAt) + 72 * 3_600_000).toISOString();
    const wk = await runSoulMaintenance({
      store,
      tenant: TENANT,
      now: threeDaysLater,
      config: resolveSoulConfig({}),
      trigger: "manual",
      llmCallBudget: 0,
    });
    expect(wk.mood?.written).toBe(true);

    const state3 = moodStateRow(db);
    const readBaseline = (): number => {
      const row = db.prepare("SELECT baseline_valence FROM soul_state").get() as { baseline_valence: number | null } | undefined;
      return Number(row?.baseline_valence ?? 0);
    };
    const base3 = readBaseline();
    const base1 = FIRST_BASELINE;
    const dev1 = Number(state1!.valence) - base1;
    const dev3 = Number(state3!.valence) - base3;
    expect(Math.abs(Number(state1!.valence))).toBeGreaterThan(0.05);
    const ratio = Math.abs(dev3) / Math.abs(dev1);
    // 三天 = 1.5 个 48h 半衰期：偏离量剩 2^-1.5 ≈ 0.354，再乘向中立的收缩 0.905 ≈ 0.320。
    expect(ratio).toBeGreaterThanOrEqual(0.31);
    expect(ratio).toBeLessThanOrEqual(0.34);

    const decayRow = moodEvents(db).find((e) => e.kind === "decay");
    expect(decayRow).toBeDefined();
    expect(String(decayRow!.note)).toContain("48h");
    expect(Math.abs(Number(decayRow!.delta_valence))).toBeGreaterThan(0.005);

    // —— 心境对召回的影响：符号先按衰减算，再喂给排序 ——
    const sign1 = moodSignAt(
      { valence: Number(state1!.valence), baselineValence: 0, updatedAt: NOW1 },
      NOW1,
      Number(state1!.half_life_hours),
    );
    const sign3 = moodSignAt(
      { valence: Number(state3!.valence), baselineValence: 0, updatedAt: threeDaysLater },
      threeDaysLater,
      Number(state3!.half_life_hours),
    );
    const veryLate = new Date(Date.parse(threeDaysLater) + 7 * 86_400_000).toISOString();
    const signLate = moodSignAt(
      { valence: Number(state3!.valence), baselineValence: 0, updatedAt: threeDaysLater },
      veryLate,
      Number(state3!.half_life_hours),
    );
    expect(sign1).toBe(-1);
    expect(Math.abs(dev3)).toBeLessThan(0.05);
    expect(sign3).toBe(0);
    expect(signLate).toBe(0);
    expect(moodSignalOf({ valence: -0.2 } as never, sign1, 0.03)).toBeCloseTo(0.03, 6);
    expect(moodSignalOf({ valence: 0.2 } as never, sign1, 0.03)).toBe(0);
    expect(moodSignalOf({ valence: -0.2 } as never, sign3, 0.03)).toBe(0);

    expect(Number(state3!.half_life_hours)).toBeGreaterThanOrEqual(36);
    expect(Number(state3!.half_life_hours)).toBeLessThanOrEqual(168);
    expect(Number(state3!.half_life_hours)).toBe(48);
  });
});

describe("P5 端到端：负面读数下拉、正面读数回升（情绪惯性不是随机数）", () => {
  it("同租户先三条负面再三条正面：心境偏离由负转升，<soul-feeling> 文本随之改变", async () => {
    const store = makeStore();
    const db = dbOf(store);
    const NEG = "2026-11-10T00:00:00.000Z";
    seed(store, [
      { id: "r-neg-1", at: "2026-11-09T23:10:00.000Z", object: "召回链路", label: "恼火", valence: -0.45, arousal: 0.6 },
      { id: "r-neg-2", at: "2026-11-09T23:25:00.000Z", object: "召回链路", label: "恼火", valence: -0.5, arousal: 0.6 },
      { id: "r-neg-3", at: "2026-11-09T23:40:00.000Z", object: "召回链路", label: "恼火", valence: -0.4, arousal: 0.5 },
    ]);
    const downRun = await runSoulMaintenance({
      store, tenant: TENANT, now: NEG, config: resolveSoulConfig({}), trigger: "manual", llmCallBudget: 0,
    });
    expect(downRun.mood?.written).toBe(true);
    const down = moodStateRow(db)!;
    expect(Number(down.valence)).toBeLessThan(-0.02);
    const turnDown = await assembleSoulTurn({ store, tenant: TENANT, now: NEG });

    const POS = "2026-11-10T00:40:00.000Z";
    seed(store, [
      { id: "r-pos-1", at: "2026-11-10T00:15:00.000Z", object: "召回链路", label: "踏实", valence: 0.5, arousal: 0.45 },
      { id: "r-pos-2", at: "2026-11-10T00:25:00.000Z", object: "召回链路", label: "踏实", valence: 0.55, arousal: 0.45 },
      { id: "r-pos-3", at: "2026-11-10T00:35:00.000Z", object: "召回链路", label: "踏实", valence: 0.45, arousal: 0.4 },
    ]);
    const upRun = await runSoulMaintenance({
      store, tenant: TENANT, now: POS, config: resolveSoulConfig({}), trigger: "manual", llmCallBudget: 0,
    });
    expect(upRun.mood?.written).toBe(true);
    const up = moodStateRow(db)!;
    expect(Number(up.valence)).toBeGreaterThan(Number(down.valence));
    // 回升幅度必须真的可见（≥0.1），否则这条用例抓不住「正面通路失效」。
    expect(Number(up.valence) - Number(down.valence)).toBeGreaterThan(0.1);
    // 而且必须真的越过中性线：把正面读数效价置 0、只留先验也能过差值断言。
    expect(Number(up.valence)).toBeGreaterThan(0);
    const turnUp = await assembleSoulTurn({ store, tenant: TENANT, now: POS });
    expect(turnUp.text).not.toBe(turnDown.text);

    const appraisals = moodEvents(db).filter((e) => e.kind === "appraisal");
    expect(appraisals.length).toBeGreaterThanOrEqual(2);
    const allCauses = appraisals.flatMap((e) => JSON.parse(String(e.cause_event_ids_json ?? "[]")) as string[]);
    expect(allCauses).toEqual(expect.arrayContaining(["r-neg-1#after", "r-pos-1#after"]));
    expect(Number(appraisals[0]!.delta_valence)).toBeLessThan(0);
    expect(Number(appraisals[appraisals.length - 1]!.delta_valence)).toBeGreaterThan(0);
  });
});

describe("P5 端到端：调度器真实 tick 也落心境行（不是只有手动 worker 路径）", () => {
  it("runSoulMaintenanceTick 一轮之后 mood_state / mood_events / 读数行都在", async () => {
    const store = makeStore();
    const db = dbOf(store);
    const at = new Date(Date.now() - 30 * 60_000).toISOString();
    seed(store, [{ id: "r-tick", at, object: "召回链路", label: "不安", valence: -0.3, arousal: 0.6 }]);

    const summary = await runSoulMaintenanceTick({ store, filter: TENANT, config: resolveSoulConfig({}) });
    expect(summary.tenants).toBe(1);

    const state = moodStateRow(db);
    expect(state).toBeDefined();
    expect(Number(state!.half_life_hours)).toBe(48);
    const cause = JSON.parse(String(state!.cause_event_ids_json ?? "[]")) as string[];
    expect(cause).toContain("r-tick#after");

    const events = moodEvents(db);
    expect(events.some((e) => e.kind === "appraisal")).toBe(true);

    const row = readingRows(db).find((r) => r.episode_id === "r-tick#after");
    expect(row).toBeDefined();
    expect(String(row!.label).length).toBeGreaterThan(0);
  });

  it("账本写不进去就不打标：这批读数留给下一 tick，缺口不被「已积过」掩掉", async () => {
    const store = makeStore();
    const db = dbOf(store);
    seed(store, [{ id: "r-ledger-gap", at: "2026-11-09T22:00:00.000Z", object: "账本缺口", label: "不安", valence: -0.2, arousal: 0.5 }]);
    const marks: string[][] = [];
    const realMark = store.markSoulEmotionsMoodIntegrated.bind(store);
    store.markSoulEmotionsMoodIntegrated = (t, ids, at2) => {
      marks.push(ids);
      return realMark(t, ids, at2);
    };
    // 账本被拒：一行没写、也没有一行本来就在
    store.commitSoulMoodEvents = () => ({ inserted: 0, present: 0 });

    const report = await runSoulMaintenance({
      store,
      tenant: TENANT,
      now: "2026-11-10T00:00:00.000Z",
      config: resolveSoulConfig({}),
      trigger: "manual",
      llmCallBudget: 0,
    });
    // 心境本身写进去了，但账本没着落 → 不打标，读数留待重试
    expect(report.mood?.written).toBe(true);
    expect(report.moodEpisodesIntegrated).toBe(0);
    expect(marks).toEqual([]);
    const row = db
      .prepare("SELECT mood_integrated_at FROM soul_emotions WHERE episode_id = ?")
      .get("r-ledger-gap#after") as { mood_integrated_at: string | null };
    expect(row.mood_integrated_at).toBeNull();
  });

  it("心境原因写入前过滤历史脏对象：「你说」不会被当成原因一直挂在心境上", async () => {
    const store = makeStore();
    const db = dbOf(store);
    seed(store, [{ id: "r-dirty-object", at: "2026-11-09T22:00:00.000Z", object: "账本缺口", label: "不安", valence: -0.2, arousal: 0.5 }]);
    await runSoulMaintenance({
      store,
      tenant: TENANT,
      now: "2026-11-10T00:00:00.000Z",
      config: resolveSoulConfig({}),
      trigger: "manual",
      llmCallBudget: 0,
    });
    // 修复前的情绪表里可能存着空对象/元话语对象；模拟成上一轮写进 soul_state 的历史值
    db.prepare("DELETE FROM soul_emotions").run();
    db.prepare("UPDATE soul_state SET emotion_object = ?, emotion_label = ?").run("你说", "意外");

    await runSoulMaintenance({
      store,
      tenant: TENANT,
      now: "2026-11-10T01:00:00.000Z",
      config: resolveSoulConfig({}),
      trigger: "manual",
      llmCallBudget: 0,
    });
    const row = db.prepare("SELECT emotion_object, emotion_label FROM soul_state").get() as {
      emotion_object: string | null;
      emotion_label: string | null;
    };
    // 原因被门掉；标签是读数，允许留着
    expect(row.emotion_object).toBeNull();
    expect(row.emotion_label).toBe("意外");
  });
});

describe("P5 Round7/13：10 分钟节拍下自然衰减要落账，但不是每 tick 一条（A2 复核）", () => {
  it("连续 24 个无新读数 tick：decay 行 ≥1 且远少于 tick 数", async () => {
    const store = makeStore();
    const db = dbOf(store);
    const T1 = "2026-11-10T00:00:00.000Z";
    seed(store, [
      { id: "r-d1", at: "2026-11-09T23:10:00.000Z", object: "召回链路", label: "恼火", valence: -1, arousal: 0.7 },
      { id: "r-d2", at: "2026-11-09T23:25:00.000Z", object: "召回链路", label: "恼火", valence: -1, arousal: 0.7 },
      { id: "r-d3", at: "2026-11-09T23:40:00.000Z", object: "召回链路", label: "恼火", valence: -1, arousal: 0.7 },
    ]);
    await runSoulMaintenance({ store, tenant: TENANT, now: T1, config: resolveSoulConfig({}), trigger: "manual", llmCallBudget: 0 });
    for (let i = 1; i <= 24; i += 1) {
      const at = new Date(Date.parse(T1) + i * 10 * 60_000).toISOString();
      await runSoulMaintenance({ store, tenant: TENANT, now: at, config: resolveSoulConfig({}), trigger: "manual", llmCallBudget: 0 });
    }
    const rows = db.prepare("SELECT kind, delta_valence FROM soul_mood_events ORDER BY at ASC").all() as Array<{ kind: string; delta_valence: number }>;
    const decays = rows.filter((r) => r.kind === "decay");
    expect(decays.length).toBeGreaterThanOrEqual(1);
    // 24 个 tick 里最多 6 条（4h 自然衰减约 0.055，跨 5~6 档）；关键是「不是每 tick 一条」。
    expect(decays.length).toBeLessThanOrEqual(6);
    expect(Math.abs(Number(decays[decays.length - 1]!.delta_valence))).toBeGreaterThan(0);
    // 调节是「进入调节」这个事件，不是状态：整段只该记一次。
    const regs = rows.filter((r) => r.kind === "regulation");
    expect(regs.length).toBeGreaterThanOrEqual(1);
    expect(regs.length).toBeLessThanOrEqual(1);
  });
});
