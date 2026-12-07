/**
 * P5 心境动力学（纯函数）：半衰期 36–168h（默认 48h，恢复 ADR 口径）的衰减与调节。
 *
 * 这些数字是验收口径的一部分，不靠「手感」：48h 半衰期就是 factor=0.5，
 * 三天（1.5 个半衰期）后偏离量必须落在 2^-1.5 ≈ 0.354 倍附近。
 *
 * 情绪评价链（appraiseEmotion / 归因一致性门 / 承诺到期 / 重评）已随 ADR-0031/0032 退场：
 * 标签现在由 LLM 每轮自评给出，代码只做心境聚合、衰减与调节。
 */
import { describe, expect, it } from "vitest";
import {
  MOOD_HALF_LIFE_DEFAULT_HOURS,
  MOOD_HALF_LIFE_MAX_HOURS,
  MOOD_HALF_LIFE_MIN_HOURS,
  decayMoodTowardBaseline,
  moodDecayFactor,
  moodSignAt,
  normalizeMoodHalfLife,
  regulateMood,
  type MoodState,
} from "../emotion.js";

function mood(partial: Partial<MoodState> = {}): MoodState {
  return {
    valence: 0.8,
    arousal: 0.6,
    baselineValence: 0.3,
    baselineArousal: 0.4,
    updatedAt: "2026-11-01T00:00:00.000Z",
    sampleCount: 3,
    ...partial,
  };
}

describe("半衰期口径：36–168h，默认 48h", () => {
  it("任何来源的半衰期都夹进 36–168（24→36，48→48，500→168，缺省 48）", () => {
    expect(normalizeMoodHalfLife(24)).toBe(MOOD_HALF_LIFE_MIN_HOURS);
    expect(normalizeMoodHalfLife(48)).toBe(48);
    expect(normalizeMoodHalfLife(500)).toBe(MOOD_HALF_LIFE_MAX_HOURS);
    expect(normalizeMoodHalfLife(undefined)).toBe(MOOD_HALF_LIFE_DEFAULT_HOURS);
    expect(MOOD_HALF_LIFE_MIN_HOURS).toBe(36);
    expect(MOOD_HALF_LIFE_MAX_HOURS).toBe(168);
    expect(MOOD_HALF_LIFE_DEFAULT_HOURS).toBe(48);
  });

  it("48h 正好衰减一半，24h 是 2^-0.5", () => {
    const base = "2026-11-01T00:00:00.000Z";
    expect(moodDecayFactor(48, base, "2026-11-03T00:00:00.000Z")).toBeCloseTo(0.5, 6);
    expect(moodDecayFactor(48, base, "2026-11-02T00:00:00.000Z")).toBeCloseTo(Math.SQRT1_2, 4);
    // 时间不可解析 / 没前进：不虚构衰减。
    expect(moodDecayFactor(48, base, "not-a-date")).toBe(1);
    expect(moodDecayFactor(48, base, base)).toBe(1);
  });

  it("三天后心境按 48h 半衰期回落到基线，偏离量落在 2^-1.5 附近", () => {
    const d0 = mood({ valence: 0.8, baselineValence: 0.3 });
    const dev0 = d0.valence - d0.baselineValence;
    const d3 = decayMoodTowardBaseline(d0, "2026-11-04T00:00:00.000Z", 48);
    const expected = Math.pow(2, -1.5);
    expect(d3.factor).toBeCloseTo(expected, 6);
    const ratio = (d3.valence - 0.3) / dev0;
    expect(ratio).toBeGreaterThanOrEqual(0.33);
    expect(ratio).toBeLessThanOrEqual(0.37);
    // 基线本身不动：衰减是「偏离回落」，不是把基线也拉低。
    expect(d3.valence).toBeCloseTo(0.3 + 0.5 * expected, 6);
  });

  it("召回用的心境符号先衰减再判向：三天后仍偏负，一周后归 0", () => {
    const d0 = mood({ valence: -0.5, baselineValence: 0.0, updatedAt: "2026-11-01T00:00:00.000Z" });
    expect(moodSignAt(d0, "2026-11-01T01:00:00.000Z", 48)).toBe(-1);
    // 三天（1.5 个半衰期）：-0.5 → -0.177，仍过 0.05 阈值。
    expect(moodSignAt(d0, "2026-11-04T00:00:00.000Z", 48)).toBe(-1);
    // 一周（168h = 3.5 个半衰期）：-0.5 → -0.044，低于阈值归 0（宁缺毋滥）。
    expect(moodSignAt(d0, "2026-11-08T00:00:00.000Z", 48)).toBe(0);
    // 两周（336h = 7 个半衰期）：更弱，仍归 0。
    expect(moodSignAt(d0, "2026-11-15T00:00:00.000Z", 48)).toBe(0);
  });
});

describe("心境调节：只回收超出阈值的部分", () => {
  it("小偏离不调节（不伪造「我调节了自己」）", () => {
    const r = regulateMood(mood({ valence: 0.55, baselineValence: 0.3, arousal: 0.4, baselineArousal: 0.4 }));
    expect(r.applied).toBe(false);
    expect(r.deltaValence).toBe(0);
    expect(r.mood.valence).toBe(0.55);
  });

  it("大偏离往基线回拉约 20% 的超出量，不归零", () => {
    const r = regulateMood(mood({ valence: 1, baselineValence: 0.3, arousal: 0.4, baselineArousal: 0.4 }));
    expect(r.applied).toBe(true);
    const excess = 1 - 0.3;
    // 只回收 (excess - trigger) 的 20%。
    expect(r.mood.valence).toBeCloseTo(1 - (excess - 0.35) * 0.2, 6);
    expect(r.mood.valence).toBeGreaterThan(0.3);
    expect(r.deltaValence).toBeLessThan(0);
  });
});
