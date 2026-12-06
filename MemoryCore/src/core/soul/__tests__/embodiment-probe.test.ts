/**
 * 判据6「回复体现」探针：锁口径、锁降级、锁不冒充 0。
 *
 * 这组用例的重点不是算得准，而是**读不出来时必须显式失败**——探针是证明面，
 * 一旦把「没数据」报成「0 命中」，报告就会把缺采集写成不合格（或反过来洗绿）。
 */
import { describe, expect, it } from "vitest";
import { probeEmbodiment } from "../embodiment-probe.js";
import type { EmbodimentDb } from "../embodiment-probe.js";

const SIGS = new Set(["说一声", "等你拍板", "要不要我"]);

function fakeDb(rows: unknown[], capture?: { sql?: string; params?: unknown[] }): EmbodimentDb {
  return {
    prepare(sql: string) {
      if (capture) capture.sql = sql;
      return {
        all(...params: unknown[]) {
          if (capture) capture.params = params;
          return rows;
        },
      };
    },
  };
}

function row(ms: number, text: string, sessionKey = "s1"): Record<string, unknown> {
  return { record_id: `r-${ms}`, session_key: sessionKey, message_text: text, timestamp: ms };
}

const T0 = Date.parse("2026-11-20T00:00:00.000Z");
const HOUR = 3_600_000;

describe("probeEmbodiment", () => {
  it("命中率按「回复条数」算，不按短语出现次数算", () => {
    const db = fakeDb([
      row(T0, "改完我先跑一遍，要不要我看一眼？说一声就动。"),
      row(T0 + HOUR, "这句客套，没有那些词。"),
      row(T0 + 2 * HOUR, "等你拍板。"),
    ]);
    const out = probeEmbodiment(db, { sinceMs: T0 - 1, untilMs: T0 + 3 * HOUR, signatures: SIGS, splitAtMs: null });
    expect(out.signatures).toBe(3);
    expect(out.replies).toBe(3);
    // 第 1 条命中 2 个短语，但只算 1 条命中回复 —— 否则「短语堆得多的那一句」会拉高整段。
    expect(out.withSignature).toBe(2);
    expect(out.hitRate).toBe(0.667);
    expect(out.bySignature["说一声"]).toBe(1);
    expect(out.bySignature["要不要我"]).toBe(1);
    expect(out.bySignature["等你拍板"]).toBe(1);
  });

  it("before/after 以账本首行为切点，同窗口两段分开算", () => {
    const db = fakeDb([
      row(T0, "改完我先跑一遍。"),
      row(T0 + HOUR, "改完我先跑一遍。"),
      row(T0 + 2 * HOUR, "你说一声我就动。"),
      row(T0 + 3 * HOUR, "要不要我先把测试面摸一遍。"),
    ]);
    const out = probeEmbodiment(db, {
      sinceMs: T0 - 1,
      untilMs: T0 + 4 * HOUR,
      signatures: SIGS,
      splitAtMs: T0 + 2 * HOUR,
    });
    expect(out.before.replies).toBe(2);
    expect(out.before.withSignature).toBe(0);
    expect(out.after.replies).toBe(2);
    expect(out.after.withSignature).toBe(2);
    expect(out.after.hitRate).toBe(1);
  });

  it("关闭「句子短」这类卡指令的旁证：平均句长按段算得出有限值", () => {
    const db = fakeDb([row(T0, "短句。第二句。"), row(T0 + HOUR, "这是一条明显更长一些的回复句子，用来把均值拉开一点点。")]);
    const out = probeEmbodiment(db, { sinceMs: T0 - 1, untilMs: T0 + 2 * HOUR, signatures: SIGS, splitAtMs: null });
    expect(out.avgSentenceLen).toBeGreaterThan(0);
    expect(Number.isFinite(out.avgSentenceLen)).toBe(true);
  });

  it("空窗口给 0 与空样本，不产生 NaN", () => {
    const db = fakeDb([]);
    const out = probeEmbodiment(db, { sinceMs: T0, untilMs: T0 + HOUR, signatures: SIGS, splitAtMs: T0 });
    expect(out.replies).toBe(0);
    expect(out.hitRate).toBe(0);
    expect(out.avgSentenceLen).toBe(0);
    expect(out.before).toEqual({ replies: 0, withSignature: 0, hitRate: 0, avgSentenceLen: 0 });
    expect(out.samples).toEqual([]);
    expect(out.note).toContain("不证明因果");
  });

  it("SQL 只取助手回复，租户过滤走参数绑定（不外拼）", () => {
    const capture: { sql?: string; params?: unknown[] } = {};
    const db = fakeDb([], capture);
    probeEmbodiment(db, {
      sinceMs: T0,
      untilMs: T0 + HOUR,
      signatures: SIGS,
      splitAtMs: null,
      teamId: "t-1",
      userId: "u-1",
      agentId: "a-1",
      maxRows: 7,
    });
    expect(capture.sql).toContain("role = 'assistant'");
    expect(capture.sql).toContain("team_id = ?");
    expect(capture.sql).toContain("user_id = ?");
    expect(capture.sql).toContain("agent_id = ?");
    expect(capture.sql).toContain("LIMIT 7");
    expect(capture.params).toEqual([T0, T0 + HOUR, "t-1", "u-1", "a-1"]);
  });

  it("DB 抛错向上抛：由调用方降级成 skipped，而不是在本层吞成 0", () => {
    const db: EmbodimentDb = {
      prepare() {
        throw new Error("no such table: l0_conversations");
      },
    };
    expect(() => probeEmbodiment(db, { sinceMs: T0, untilMs: T0 + HOUR, signatures: SIGS, splitAtMs: null })).toThrow(
      /no such table/,
    );
  });
});
