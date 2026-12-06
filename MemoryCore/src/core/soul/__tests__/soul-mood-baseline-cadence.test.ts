/**
 * 基线 EMA 的推进量必须锚在**证据条数**上，而不是墙钟时间或 tick 次数。
 *
 * 历史：
 * - Round13 A2 之前：每 tick 都 ×0.02（按调用次数），60s 节拍跑 10 次 ≠ 10min 节拍跑 1 次。
 * - Round13 A2：改成按墙钟 dt 折算 α，修掉了「按次数」，但墙钟本身成了自变量。
 * - Round28：静默期不推进（events 为空时 α=0），可「有事件那一 tick」仍按 dt 折算。
 * - Round41（r7a2 P1-1 / P1-3）：dt 是**空档**不是**证据量**，于是 (a) 一次事件 + 7 天空档
 *   能把基线打到底（α→1.0），(b) 同一批事件按 1 分钟 vs 10 分钟节拍喂，基线差 6 倍。
 *   现在 α = 1-(1-0.02)^n（n = 本轮吸收到的可用事件条数），时间彻底不进公式。
 */
import { describe, expect, it } from "vitest";
import {
  baselineEmaAlphaForCount,
  emptyMood,
  integrateMood,
  type MoodState,
} from "../emotion.js";
import { BASELINE_EMA_ALPHA } from "../traits.js";

const T0 = "2026-11-19T00:00:00.000Z";
const at = (minutes: number) => new Date(Date.parse(T0) + minutes * 60_000).toISOString();
const CFG = { moodHalfLifeHours: 48, emotionHalfLifeHours: 3 } as never;
const EVENT = [{
  id: "e1",
  at: T0,
  valence: -0.9,
  arousal: 0.7,
  dominance: 0.5,
  intensity: 1,
  halfLifeHours: 3,
  label: "worry",
  object: "他",
  source: "lexicon",
}] as never;

const eventAt = (id: string, atIso: string) => ({
  id,
  at: atIso,
  valence: -0.7,
  arousal: 0.5,
  dominance: 0.5,
  intensity: 1,
  halfLifeHours: 24,
  label: "worry",
  object: "他",
  source: "lexicon",
}) as never;

describe("基线 EMA 的推进量锚在证据条数上（Round41 P1-1 / P1-3）", () => {
  it("一条事件 = 一个参考步 α=0.02；n 条按 1-(1-α)^n 复合；0 条不推进", () => {
    expect(baselineEmaAlphaForCount(1)).toBeCloseTo(BASELINE_EMA_ALPHA, 12);
    expect(baselineEmaAlphaForCount(0)).toBe(0);
    expect(baselineEmaAlphaForCount(2)).toBeCloseTo(1 - (1 - BASELINE_EMA_ALPHA) ** 2, 12);
    expect(baselineEmaAlphaForCount(3)).toBeCloseTo(1 - (1 - BASELINE_EMA_ALPHA) ** 3, 12);
  });

  it("P1-1：一条事件 + 任意长度空档，证据那一腿恒定（旧实现 7 天空档推到 α=1.0）", () => {
    const seed = integrateMood(null, [], T0, CFG);
    // 同一轮心境、同一条事件，只把「空档」拉长。
    const base: MoodState = { ...seed, valence: 0.6, baselineValence: 0.5, sampleCount: 3 };
    const gaps = [10, 60, 6 * 60, 24 * 60, 7 * 24 * 60];
    // 基线位移 = 证据腿（α·(目标-基线)）+ A2 中立收缩腿。收缩腿与墙钟成正比、证据腿不该动，
    // 所以判据是「把无事件的同一空档减掉之后，剩下的证据腿恒定」——直接卡总位移会把收缩腿算进去
    // （7 天空档光收缩就有 -0.104，与「一次事件不改变底子」无关）。
    const legs = gaps.map((gap) => {
      const withEvent = integrateMood(base, [{ ...(eventAt("p1", T0) as Record<string, unknown>), valence: -0.6 }] as never, at(gap), CFG);
      const healOnly = integrateMood(base, [] as never, at(gap), CFG);
      return withEvent.baselineValence - healOnly.baselineValence;
    });
    for (const [i, leg] of legs.entries()) {
      // ① 证据腿上界：一步 α=0.02、Δ 最多 2.0 → ≤ 0.04（旧实现 24h 整条位移是 -0.594、7d -0.887）。
      expect(Math.abs(leg)).toBeLessThanOrEqual(BASELINE_EMA_ALPHA * 2 + 1e-9);
      // ② 证据腿随空档**不增**：墙钟再也不是放大倍数（旧实现是 7 天 → α=1.0 的放大）。
      // 实测 10min -0.00999 / 1h -0.00991 / 6h -0.00949 / 24h -0.00802 / 7d -0.00129：
      // 7 天那条事件自己先衰到近零（halfLifeHours=24），能被推进的量自然变少 —— 这是网页
      // 「证据有多新」的物理差，方向是**变小**，与旧实现「空档越长位移越大」正好相反。
      if (i > 0) expect(Math.abs(leg)).toBeLessThanOrEqual(Math.abs(legs[i - 1]!) + 1e-12);
    }
    // ③ 而总位移确实会随空档变大 —— 那是 A2 收缩腿，不是证据腿（这一条把两条腿分开钉住）。
    expect(Math.abs(integrateMood(base, [] as never, at(7 * 24 * 60), CFG).baselineValence - base.baselineValence)).toBeGreaterThan(0.05);
  });

  it("P1-3：同一批 60 条事件，1 分钟 / 10 分钟 / 60 分钟节拍喂出同一条基线", () => {
    const TOTAL = 60;
    const spanMin = 600; // 10 小时
    const events = Array.from({ length: TOTAL }, (_, i) =>
      eventAt("b" + i, at(Math.round((i * spanMin) / (TOTAL - 1)))));
    const seed = integrateMood(null, [], T0, CFG);

    const run = (tickMin: number): MoodState => {
      let mood = seed;
      let cursor = 0;
      for (let m = tickMin; m <= spanMin; m += tickMin) {
        const batch = events.filter((e) => {
          const t = (Date.parse((e as { at: string }).at) - Date.parse(T0)) / 60_000;
          return t > cursor && t <= m;
        });
        cursor = m;
        mood = integrateMood(mood, batch, at(m), CFG);
      }
      return mood;
    };

    const d1 = run(1);
    const d10 = run(10);
    const d60 = run(60);
    // 旧实现：tickMin=1 得 -0.077、tickMin=10 得 -0.482（差 0.4，6 倍）。现在三条曲线收敛到 1e-3 内：
    // 残余 ≤4.4e-4 的唯一来源是「事件在 tick 末尾才被吸收、吸收时已按自身 at 衰减」——60 分钟节拍里
    // 一条事件最多晚 59 分钟才进公式，强度先自己掉一截。这是批处理的物理差，不是节拍进公式。
    expect(Math.abs(d1.baselineValence - d10.baselineValence)).toBeLessThan(1e-3);
    expect(Math.abs(d60.baselineValence - d10.baselineValence)).toBeLessThan(1e-3);
    // 而且这 60 条证据确实把底子推下去了（不是「三条都一样地不动」）：
    // 60 条 × α=0.02 复合到 α≈0.70，目标 -0.6 → 基线落到 ≈ -0.42。
    expect(d10.baselineValence).toBeLessThan(-0.4);
  });

  it("静默期基线不被证据推动（α=0），只由 A2 的向中立收缩腿负责", () => {
    const seed = integrateMood(null, EVENT, T0, CFG);
    let dense = seed;
    for (let i = 1; i <= 10; i += 1) dense = integrateMood(dense, [], at(i), CFG);
    const sparse = integrateMood(seed, [], at(10), CFG);
    // 静默期只允许 A2 的那条收缩腿动：10 分钟 2^(-1/6/504) 只收 2.3e-6（0.009 × 该量），
    // 与两者间的切法无关；「起点不为 0 时确实会往中立收」由下面那条 A2 用例守。
    expect(Math.abs(sparse.baselineValence - seed.baselineValence)).toBeLessThan(1e-5);
    expect(Math.abs(dense.baselineValence - seed.baselineValence)).toBeLessThan(1e-5);
    expect(sparse.baselineValence).toBeCloseTo(dense.baselineValence, 9);
  });

  it("A2（both + 21d）：静默期基线向中立收缩，但慢到 10 分钟看不出、30 天才走完六成", () => {
    // 起点模拟「五天坏日子」的底子：心境与基线都被压到 -0.7。
    const bad: MoodState = {
      ...emptyMood(T0),
      valence: -0.7,
      baselineValence: -0.7,
      arousal: 0.3,
      baselineArousal: 0.3,
      dominance: 0.5,
      baselineDominance: 0.5,
      sampleCount: 5,
    };

    // ① 10 分钟静默：只收 1.6e-4，肉眼不可见（不会因为一次 tick 抖动就把底子抹平）。
    const tenMin = integrateMood(bad, [], at(10), CFG);
    expect(Math.abs(tenMin.baselineValence - -0.7)).toBeLessThan(1e-3);
    expect(tenMin.baselineValence).toBeGreaterThan(-0.7);

    // ② 空跑 30 天：0.7 × 2^-(720/504) ≈ 0.26，脱离 |0.3| 的「底子偏低」档。
    let quiet = bad;
    for (let h = 1; h <= 30 * 24; h += 1) {
      quiet = integrateMood(quiet, [], new Date(Date.parse(T0) + h * 3_600_000).toISOString(), CFG);
    }
    expect(quiet.baselineValence).toBeCloseTo(-0.26, 2);
    expect(Math.abs(quiet.baselineValence)).toBeLessThan(0.3);

    // ③ 同一次 10 分钟里，证据推动（≈1.5e-2）远大于中立收缩（≈1.6e-4）——
    // 收缩不是「新证据也不算数」的另一种写法。
    const withEvidence = integrateMood(bad, [{
      id: "p1",
      at: T0,
      valence: 0.8,
      arousal: 0.6,
      dominance: 0.5,
      intensity: 1,
      halfLifeHours: 3,
      label: "warm",
      object: "他",
      source: "lexicon",
    }] as never, at(10), CFG);
    expect(withEvidence.baselineValence - -0.7).toBeGreaterThan(0.01);
  });

  it("有证据时基线才动，且与事件分成几批无关（Round28 + Round41）", () => {
    const seed = integrateMood(null, [], T0, CFG);
    const template = EVENT[0] as unknown as Record<string, unknown>;
    const many = Array.from({ length: 10 }, (_, i) => ({ ...template, id: "m" + i })) as never;
    const oneShot = integrateMood(seed, many, at(10), CFG);
    let perTick = seed;
    for (let i = 1; i <= 10; i += 1) {
      perTick = integrateMood(perTick, [{ ...template, id: "m" + i }] as never, at(i), CFG);
    }
    // 证据推动基线（方向与事件一致）；「10 条一次到账」与「10 个 tick 各 1 条」推进量同级。
    expect(oneShot.baselineValence).toBeLessThan(seed.baselineValence - 1e-6);
    expect(perTick.baselineValence).toBeLessThan(seed.baselineValence - 1e-6);
    expect(Math.abs(perTick.baselineValence - oneShot.baselineValence)).toBeLessThan(0.005);
  });

  it("同一段 6 小时静默：60s×360 与 10min×36 的基线与心境一致", () => {
    const seed = integrateMood(null, EVENT, T0, CFG);
    let dense = seed;
    for (let i = 1; i <= 360; i += 1) dense = integrateMood(dense, [], at(i), CFG);
    let sparse = seed;
    for (let i = 1; i <= 36; i += 1) sparse = integrateMood(sparse, [], at(i * 10), CFG);
    expect(dense.baselineValence).toBeCloseTo(sparse.baselineValence, 5);
    expect(dense.valence).toBeCloseTo(sparse.valence, 5);
  });
});
