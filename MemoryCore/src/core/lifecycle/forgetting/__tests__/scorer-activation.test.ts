import { describe, expect, it } from "vitest";
import {
  activationFactor,
  activationReuse,
  classify,
  scoreFor,
  DEFAULT_FORGETTING_CONFIG,
} from "../scorer.js";
import type { MemoryRecord } from "../../../record/l1-writer.js";

/**
 * 2026-12-07：取用强度（ACT-R 激活）进遗忘打分——回归断言。
 *
 * 病历：打分原本 = significance × priority × decay(age)，recall_count 只用于徽章/排序，
 * 完全不进遗忘判定 → 被反复取用的记忆按年龄归档、从没用过的反而留着，与人的记忆相反。
 * 本文件锁住三件事：无历史时逐位不变、用过的不该先忘、factor 有上下界。
 */
const DAY = 86_400_000;
/** 固定时钟：纯函数测试不依赖真实时间（scoreFor/classify 的 now 由调用方传入）。 */
const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);

const GAIN = 3;
/** 用例 b/c 用的判定口径：阈值抬到 0.2，让 A/B/C 的年龄差异真正落在阈值两侧。 */
const cfgOn = { ...DEFAULT_FORGETTING_CONFIG, lowThreshold: 0.2 };
const cfgOff = { ...cfgOn, activationEnabled: false };

interface MkOpts {
  id?: string;
  daysOld: number;
  significance?: number;
  priority?: number;
  /** metadata.recall_count */
  recallCount?: number;
  /** metadata.last_recalled_at = NOW - lastDaysAgo 天 */
  lastDaysAgo?: number;
  /** 直接给 last_recalled_at（测未来/不可解析） */
  lastRaw?: string;
}

function mk(o: MkOpts): MemoryRecord {
  const t = new Date(NOW - o.daysOld * DAY).toISOString();
  const meta: Record<string, unknown> = { activity_start_time: t, occurred_at: t };
  if (o.recallCount !== undefined) meta.recall_count = o.recallCount;
  if (o.lastDaysAgo !== undefined) meta.last_recalled_at = new Date(NOW - o.lastDaysAgo * DAY).toISOString();
  if (o.lastRaw !== undefined) meta.last_recalled_at = o.lastRaw;
  // 真实落库形状（P2a）：soul 字段在 MemoryRecord 顶层，metadata 只带时间锚；
  // createdAt 留空 → ageDaysOf 回退 occurred_at 链（与 scorer.test.ts 同款）。
  return {
    id: o.id ?? "m",
    content: "c",
    type: "episodic",
    priority: o.priority ?? 50,
    scene_name: "s",
    source_message_ids: [],
    metadata: meta,
    timestamps: [t],
    occurred_at: t,
    significance: o.significance ?? 0.2,
    createdAt: "",
    updatedAt: "",
    version: 1,
    sessionKey: "k",
    sessionId: "sid",
  } as unknown as MemoryRecord;
}

describe("forgetting scorer · 取用强度（ACT-R 激活）", () => {
  it("a) 无任何取用历史 → reuse=0、factor 恰好 1、分数与关闭 activation 逐位相等", () => {
    for (const daysOld of [31, 40, 45, 60, 120]) {
      const rec = mk({ daysOld });
      expect(activationReuse(rec, NOW)).toBe(0);
      expect(activationFactor(rec, cfgOn, NOW)).toBe(1);
      // toBe 是逐位严格相等（非 toBeCloseTo）：这是「输出与今天完全一致」的快照式断言
      expect(scoreFor(rec, cfgOn, NOW)).toBe(scoreFor(rec, cfgOff, NOW));
    }
    // 有次数但没有可用时刻（无法判断新鲜度）→ 同样不加成，逐位一致
    const countNoTs = mk({ daysOld: 40, recallCount: 6 });
    expect(activationReuse(countNoTs, NOW)).toBe(0);
    expect(scoreFor(countNoTs, cfgOn, NOW)).toBe(scoreFor(countNoTs, cfgOff, NOW));
  });

  it("b) 用过的不该先忘：C(60d,0 次) 归档、A(40d,8 次) 保留", () => {
    const A = mk({ id: "A", daysOld: 40, recallCount: 8, lastDaysAgo: 10 });
    const B = mk({ id: "B", daysOld: 35 });
    const C = mk({ id: "C", daysOld: 60 });

    const archived = [A, B, C].filter((r) => classify(r, cfgOn, NOW) === "archive").map((r) => r.id);
    expect(archived).toContain("C");
    expect(archived).not.toContain("A");

    // 分数两侧：A 被取用强度顶到阈值上方，C 仍在阈值下方
    expect(scoreFor(A, cfgOn, NOW)).toBeGreaterThan(cfgOn.lowThreshold);
    expect(scoreFor(C, cfgOn, NOW)).toBeLessThan(cfgOn.lowThreshold);

    // 判别力（改造前的行为）：关掉激活 → A 按纯年龄被归档。没有这条，用例 b 证明不了任何东西。
    expect(classify(A, cfgOff, NOW)).toBe("archive");
  });

  it("c) 同一行：reuse 越大分数单调不减（且至少一处严格上升）", () => {
    const counts = [0, 1, 2, 4, 8, 16];
    const scores = counts.map((c) => scoreFor(mk({ daysOld: 45, recallCount: c, lastDaysAgo: 5 }), cfgOn, NOW));
    for (let i = 1; i < scores.length; i += 1) expect(scores[i]).toBeGreaterThanOrEqual(scores[i - 1]);
    expect(scores[scores.length - 1]).toBeGreaterThan(scores[0]);
  });

  it("d) factor 上界 = 1+GAIN（reuse 极大时饱和，不把分数顶穿）", () => {
    const huge = mk({ daysOld: 45, recallCount: 1e9, lastDaysAgo: 0 });
    const f = activationFactor(huge, cfgOn, NOW);
    expect(f).toBeGreaterThan(1 + GAIN - 1e-6);
    expect(f).toBeLessThan(1 + GAIN); // 严格小于：reuse/(1+reuse) < 1
    expect(f).toBeLessThanOrEqual(1 + (cfgOn.activationGain ?? GAIN));
    expect(scoreFor(huge, cfgOn, NOW)).toBeLessThanOrEqual(1); // 总分仍被 Math.min(1, …) 封顶
  });

  it("e) activationEnabled=false → factor 恒 1（回滚杆）", () => {
    const rec = mk({ daysOld: 45, recallCount: 12, lastDaysAgo: 1 });
    expect(activationFactor(rec, cfgOff, NOW)).toBe(1);
    expect(activationReuse(rec, NOW)).toBeGreaterThan(0); // 历史仍在，只是不计入
    expect(scoreFor(rec, cfgOff, NOW)).toBeLessThan(scoreFor(rec, cfgOn, NOW));
  });

  it("f) 取用时刻在未来 / 不可解析 → 该事件被忽略，不产生负年龄", () => {
    const future = mk({ daysOld: 40, recallCount: 5, lastRaw: new Date(NOW + 5 * DAY).toISOString() });
    const junk = mk({ daysOld: 40, recallCount: 5, lastRaw: "not-a-date" });

    for (const rec of [future, junk]) {
      expect(activationReuse(rec, NOW)).toBe(0);
      expect(activationReuse(rec, NOW)).toBeGreaterThanOrEqual(0);
      expect(activationFactor(rec, cfgOn, NOW)).toBe(1);
      expect(scoreFor(rec, cfgOn, NOW)).toBe(scoreFor(rec, cfgOff, NOW));
    }
  });

  it("g) 只有 last_recalled_at 没有次数 → 按 1 次算", () => {
    const lastOnly = mk({ daysOld: 40, lastDaysAgo: 10 });
    // 1 × 2^(-10/90)：次数缺失时按「确实被取用过一次」计，不放大也不归零
    expect(activationReuse(lastOnly, NOW)).toBeCloseTo(Math.pow(2, -10 / 90), 12);
    expect(activationFactor(lastOnly, cfgOn, NOW)).toBeGreaterThan(1);
    expect(scoreFor(lastOnly, cfgOn, NOW)).toBeGreaterThan(scoreFor(mk({ daysOld: 40 }), cfgOn, NOW));
  });

  it("h) 不放宽归档门槛：minAgeDays 内恒 keep，阈值语义不变", () => {
    const fresh = mk({ daysOld: 5, recallCount: 50, lastDaysAgo: 1 });
    expect(classify(fresh, cfgOn, NOW)).toBe("keep"); // < minAgeDays：再常用也不进判定
    const oldLow = mk({ daysOld: 60 });
    expect(classify(oldLow, { ...cfgOn, lowThreshold: 0.5 }, NOW)).toBe("archive");
  });

  it("i) 纯函数：同一 now 恒同值，且 now 真被使用（不偷读 Date.now）", () => {
    const rec = mk({ daysOld: 45, recallCount: 4, lastDaysAgo: 3 });
    expect(scoreFor(rec, cfgOn, NOW)).toBe(scoreFor(rec, cfgOn, NOW));
    expect(scoreFor(rec, cfgOn, NOW)).not.toBe(scoreFor(rec, cfgOn, NOW + 30 * DAY));
    expect(activationReuse(rec, NOW)).not.toBe(activationReuse(rec, NOW + 200 * DAY));
  });

  it("j) 裸行路径（runForgettingOnStore）：metadata_json 字符串里的取用历史同样被读到", () => {
    const t = new Date(NOW - 40 * DAY).toISOString();
    const last = new Date(NOW - 10 * DAY).toISOString();
    const raw = {
      id: "raw",
      priority: 50,
      significance: 0.2,
      occurred_at: t,
      createdAt: "",
      metadata_json: JSON.stringify({ activity_start_time: t, occurred_at: t, recall_count: 8, last_recalled_at: last }),
    } as unknown as MemoryRecord;
    expect(activationReuse(raw, NOW)).toBeCloseTo(8 * Math.pow(2, -10 / 90), 12);
    expect(activationFactor(raw, cfgOn, NOW)).toBeGreaterThan(1);
    // 非法 JSON / 无取用键 → 视为无历史：factor 恰好 1，逐位回到旧打分
    const broken = { ...raw, metadata_json: "{not json" } as unknown as MemoryRecord;
    expect(activationReuse(broken, NOW)).toBe(0);
    expect(activationFactor(broken, cfgOn, NOW)).toBe(1);
  });
});
