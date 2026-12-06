import { describe, expect, it } from "vitest";
import { moodTrendCardLine, moodTrendFromEvents } from "../mood-trend.js";

/**
 * 判据 2 前半句（「turn 每轮不同且与前几轮相关」）的回归位。
 * 生产实测（2026-11-22T20:07Z）：连续 4 次 GET /v3/soul/turn 文本 sha256 前 16 位恒为
 * b3efe8751f65eb35——renderMoodLine 全是确定性映射，一个跨轮项都没有。这里钉住那个跨轮项。
 */

function ev(at: string, deltaValence: number, kind: string = "appraisal") {
  return { at, kind, deltaValence, label: "意外" };
}

describe("moodTrendFromEvents：从账本读跨轮方向", () => {
  it("尾部连着两次往下压 → 说「连着 2 次往下压」", () => {
    const t = moodTrendFromEvents([
      ev("2026-11-20T00:00:00.000Z", 0.4),
      ev("2026-11-21T00:00:00.000Z", -0.3),
      ev("2026-11-22T00:00:00.000Z", -0.2),
    ]);
    expect(t.direction).toBe("down");
    expect(t.trailingRun).toBe(2);
    expect(t.line).toBe("连着 2 次往下压，这一轮还没缓过来。");
  });

  it("尾部连着三次往回缓（乱序输入也按时间正序判）→ 说「正在缓过来」", () => {
    const t = moodTrendFromEvents([
      ev("2026-11-22T00:00:00.000Z", 0.3),
      ev("2026-11-19T00:00:00.000Z", -0.5),
      ev("2026-11-20T00:00:00.000Z", 0.2),
      ev("2026-11-21T00:00:00.000Z", 0.25),
    ]);
    expect(t.direction).toBe("up");
    expect(t.trailingRun).toBe(3);
    expect(t.line).toBe("连着 3 次往回缓，正在缓过来。");
  });

  it("只有一次同号、样本够但净和够大 → 退回「这几轮净…」", () => {
    const t = moodTrendFromEvents([
      ev("2026-11-20T00:00:00.000Z", -0.3),
      ev("2026-11-21T00:00:00.000Z", 0.2),
      ev("2026-11-22T00:00:00.000Z", -0.25),
    ]);
    expect(t.trailingRun).toBe(1);
    expect(t.line).toBe("这几轮净往下（-0.35），还没回头。");
  });

  it("样本不足 3 条且没有连续段 → null（不写没信息量的趋势）", () => {
    const t = moodTrendFromEvents([ev("2026-11-21T00:00:00.000Z", -0.02), ev("2026-11-22T00:00:00.000Z", 0.01)]);
    expect(t.line).toBeNull();
    expect(t.samples).toBe(2);
  });

  it("decay 与 regulation 不算方向：只读 appraisal", () => {
    const t = moodTrendFromEvents([
      ev("2026-11-20T00:00:00.000Z", -0.4),
      ev("2026-11-21T00:00:00.000Z", -0.4),
      ev("2026-11-22T00:00:00.000Z", 0.9, "decay"),
      ev("2026-11-22T01:00:00.000Z", 0.9, "regulation"),
    ]);
    expect(t.samples).toBe(2);
    expect(t.direction).toBe("down");
    expect(t.trailingRun).toBe(2);
  });

  it("空账本 → null 且 samples 0", () => {
    const t = moodTrendFromEvents([]);
    expect(t).toEqual({ line: null, trailingRun: 0, direction: "flat", net: 0, samples: 0 });
  });
});

describe("moodTrendCardLine：卡面版不印任何数字（判据 12 / DD4）", () => {
  it("连着往下压 → 说「连着几轮往下压」，不含次数与净和", () => {
    const t = moodTrendFromEvents([
      ev("2026-11-23T10:00:00Z", -0.2),
      ev("2026-11-23T11:00:00Z", -0.3),
    ]);
    const line = moodTrendCardLine(t);
    expect(line).toBe("连着几轮往下压，这一轮还没缓过来。");
    expect(line).not.toMatch(/\d/u);
  });

  it("往回缓 → 说「连着几轮在往回缓」，同样不带数字", () => {
    const t = moodTrendFromEvents([
      ev("2026-11-23T10:00:00Z", 0.25),
      ev("2026-11-23T11:00:00Z", 0.2),
    ]);
    const line = moodTrendCardLine(t);
    expect(line).toBe("连着几轮在往回缓，气慢慢顺了。");
    expect(line).not.toMatch(/\d/u);
  });

  it("方向不明显（净和够但没连成段）→ 仍给一句沿革，不带数字", () => {
    const t = moodTrendFromEvents([
      ev("2026-11-23T09:00:00Z", -0.05),
      ev("2026-11-23T10:00:00Z", 0.5),
      ev("2026-11-23T11:00:00Z", -0.4),
    ]);
    const line = moodTrendCardLine(t);
    expect(line).toBe(null);
  });

  it("样本不足 → null（不写「最近有点波动」这种空壳句）", () => {
    expect(moodTrendCardLine(moodTrendFromEvents([]))).toBe(null);
    expect(moodTrendCardLine(moodTrendFromEvents([ev("2026-11-23T10:00:00Z", -0.3)]))).toBe(null);
  });
});
