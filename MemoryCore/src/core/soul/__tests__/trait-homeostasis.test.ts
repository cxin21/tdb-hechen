/**
 * 特质稳态单测：半衰期回归、时间边界（判不出就不动）、clamp、1e-10 精度、停摆回归栅栏。
 */
import { describe, expect, it } from "vitest";

import { TRAIT_HOMEOSTASIS_HALF_LIFE_DAYS, decayTraitsTowardSeed } from "../trait-homeostasis.js";
import { SOUL_AXES, emptyAxisVector, type AxisVector } from "../traits.js";

const BASE_MS = Date.parse("2026-01-01T00:00:00.000Z");
const DAY_MS = 86_400_000;
const at = (days: number): string => new Date(BASE_MS + days * DAY_MS).toISOString();
const vec = (over: Partial<AxisVector> = {}): AxisVector => ({ ...emptyAxisVector(), ...over });

describe("decayTraitsTowardSeed：半衰期回归", () => {
  it("默认半衰期是 60 天（与 TRAIT_LABEL_RETIRE_DAYS 同刻度）", () => {
    expect(TRAIT_HOMEOSTASIS_HALF_LIFE_DAYS).toBe(60);
  });

  it("elapsed = 0：不动状态（applied=false，factor=1）", () => {
    const state = vec({ rigor: 0.8, warmth: 0.2 });
    const res = decayTraitsTowardSeed(state, vec(), { now: at(0), updatedAt: at(0) });
    expect(res.applied).toBe(false);
    expect(res.factor).toBe(1);
    expect(res.elapsedDays).toBe(0);
    expect(res.state).toEqual(state);
  });

  it("1 个半衰期：偏离 seed 的距离精确减半", () => {
    const state = vec({ rigor: 0.8, warmth: 0.3 });
    const seed = vec({ warmth: -0.1 });
    const res = decayTraitsTowardSeed(state, seed, { now: at(60), updatedAt: at(0) });
    expect(res.applied).toBe(true);
    expect(res.elapsedDays).toBe(60);
    expect(res.factor).toBeCloseTo(0.5, 12);
    expect(res.state.rigor).toBeCloseTo(0.4, 12); // 0 + 0.8 * 0.5
    expect(res.state.warmth).toBeCloseTo(0.1, 12); // -0.1 + 0.4 * 0.5
  });

  it("2 个半衰期：偏离剩四分之一", () => {
    const res = decayTraitsTowardSeed(vec({ rigor: 0.8 }), vec(), { now: at(120), updatedAt: at(0) });
    expect(res.factor).toBeCloseTo(0.25, 12);
    expect(res.state.rigor).toBeCloseTo(0.2, 12);
  });

  it("10 个半衰期：接近 seed，但不等于 seed", () => {
    const res = decayTraitsTowardSeed(vec({ warmth: 0.5 }), vec({ warmth: -0.3 }), {
      now: at(600),
      updatedAt: at(0),
    });
    expect(res.factor).toBeCloseTo(2 ** -10, 12);
    expect(res.state.warmth).toBeCloseTo(-0.3, 2);
    expect(res.state.warmth).not.toBe(-0.3);
  });

  it("state 与 seed 相等：幂等（重复调用同输出）", () => {
    const state = vec({ rigor: 0.2, warmth: -0.1, boundary: 0.05 });
    const opts = { now: at(60), updatedAt: at(0) };
    const first = decayTraitsTowardSeed(state, state, opts);
    const second = decayTraitsTowardSeed(state, state, opts);
    expect(first.applied).toBe(true);
    expect(first.state).toEqual(state);
    expect(second.state).toEqual(first.state);
  });
});

describe("decayTraitsTowardSeed：时间边界（判不出就不动）", () => {
  it("updatedAt 缺失：原样返回、applied=false", () => {
    const state = vec({ rigor: 0.8 });
    const res = decayTraitsTowardSeed(state, vec(), { now: at(60) });
    expect(res.applied).toBe(false);
    expect(res.factor).toBe(1);
    expect(res.state).toEqual(state);
  });

  it("updatedAt 在 now 之后：原样返回、applied=false", () => {
    const state = vec({ rigor: 0.8 });
    const res = decayTraitsTowardSeed(state, vec(), { now: at(0), updatedAt: at(1) });
    expect(res.applied).toBe(false);
    expect(res.state).toEqual(state);
  });

  it("updatedAt 不可解析：原样返回、applied=false", () => {
    const state = vec({ rigor: 0.8 });
    const res = decayTraitsTowardSeed(state, vec(), { now: at(60), updatedAt: "not-a-date" });
    expect(res.applied).toBe(false);
    expect(res.state).toEqual(state);
  });
});

describe("decayTraitsTowardSeed：clamp 与精度", () => {
  it("越界输入 clamp 到 [-1,1]", () => {
    const res = decayTraitsTowardSeed(vec({ rigor: 3, warmth: -3 }), vec({ rigor: 0.9, warmth: -0.5 }), {
      now: at(60),
      updatedAt: at(0),
    });
    expect(res.state.rigor).toBe(1); // 0.9 + 2.1 * 0.5 = 1.95 → 1
    expect(res.state.warmth).toBe(-1); // -0.5 + (-2.5) * 0.5 = -1.75 → -1
  });

  // 原用例是「round4：结果只保留 4 位小数」，期望值 0.5762。改断言到 10 位小数：4 位小数档
  // 在生产 tick（10 分钟）下会让小偏离永久停摆（见下方「停摆回归栅栏」），那不是精度不够、
  // 是功能失效——本文件回淡这一步的量化精度已改为 TRAIT_DECAY_DECIMALS = 10。
  it("精度改到 10 位小数（原 round4 的 4 位会让回淡静默停摆，故期望值从 0.5762 改到 0.5762203156）", () => {
    const res = decayTraitsTowardSeed(vec({ rigor: 0.7 }), vec({ rigor: 0.1 }), {
      now: at(20),
      updatedAt: at(0),
    });
    expect(res.factor).toBeCloseTo(2 ** (-1 / 3), 12);
    // 0.1 + 0.6 × 2^(-1/3) = 0.5762203155904598…，量化到 10 位小数。
    expect(res.state.rigor).toBe(0.5762203156);
    expect(res.state.rigor).toBe(Number(res.state.rigor.toFixed(10)));
    // 4 位小数档会把它截成 0.5762——显式排除，防止有人把精度改回去而用例仍绿。
    expect(res.state.rigor).not.toBe(Number(res.state.rigor.toFixed(4)));
  });

  it("只遍历 SOUL_AXES：不引入额外键", () => {
    const dirty = { ...vec({ rigor: 0.4 }), extra: 0.9 } as unknown as AxisVector;
    const res = decayTraitsTowardSeed(dirty, vec(), { now: at(60), updatedAt: at(0) });
    expect(Object.keys(res.state).sort()).toEqual([...SOUL_AXES].sort());
  });
});

/**
 * 停摆回归栅栏（2026-12-07）：把 worker 的写侧节奏原样搬进来——每个 tick 拿上一 tick 的值当 state、
 * 拿上一 tick 的时刻当 updatedAt（worker 回写时就把 updatedAt 推到 now，所以这正是生产节奏）。
 * 判据只能是「120 天后还在不在 0.05 以上」：用 1e-4 量化时偏离 0.1 的轴每 tick 该动 8.0e-6，
 * 被舍回原值，17280 次之后仍然是 0.1——本组用例必红。
 */
describe("decayTraitsTowardSeed：停摆回归栅栏（量化精度必须远小于单 tick 衰减量）", () => {
  /** lifecycle 缺省 tick：10 分钟。 */
  const TICK_MS = 600_000;
  /** 120 天 / 10 分钟 = 2 个半衰期。 */
  const TICKS_120_DAYS = 17_280;

  const runTicks = (start: number, ticks: number, halfLifeDays = 60): number => {
    let state = vec({ rigor: start });
    const seed = vec();
    let prevMs = 0;
    for (let i = 1; i <= ticks; i++) {
      const nowMs = i * TICK_MS;
      state = decayTraitsTowardSeed(state, seed, {
        now: new Date(BASE_MS + nowMs).toISOString(),
        updatedAt: new Date(BASE_MS + prevMs).toISOString(),
        halfLifeDays,
      }).state;
      prevMs = nowMs;
    }
    return state.rigor;
  };

  it("a) 偏离 0.1：17280 tick（120 天 = 2 个半衰期）后必须 <= 0.05（1e-4 档会停在 0.1）", () => {
    const end = runTicks(0.1, TICKS_120_DAYS);
    // 理论值 0.1 × 2^-2 = 0.025；1e-10 量化让实际值略高（实测 0.0250000027）。
    expect(end).toBeLessThanOrEqual(0.05);
    expect(end).toBeCloseTo(0.025, 3);
  });

  it("b) 偏离 0.01 的小偏离同样能回淡（17280 tick 后 < 0.005）", () => {
    const end = runTicks(0.01, TICKS_120_DAYS);
    expect(end).toBeLessThan(0.005);
    expect(end).toBeCloseTo(0.0025, 4);
  });

  it("c) 可组合性：两次 30 天 == 一次 60 天（1e-10 量化不破坏半群性质）", () => {
    const thirtyDaysLater = at(30);
    const first = decayTraitsTowardSeed(vec({ rigor: 0.1 }), vec(), { now: thirtyDaysLater, updatedAt: at(0) });
    const twice = decayTraitsTowardSeed(first.state, vec(), { now: at(60), updatedAt: thirtyDaysLater });
    const once = decayTraitsTowardSeed(vec({ rigor: 0.1 }), vec(), { now: at(60), updatedAt: at(0) });
    expect(first.factor).toBeCloseTo(2 ** (-30 / 60), 12);
    expect(twice.state.rigor).toBeCloseTo(once.state.rigor, 8);
  });

  it("d) 精度：结果保留 10 位小数（Number(x.toFixed(10)) 恒等），且仍 clamp 到 [-1,1]", () => {
    const res = decayTraitsTowardSeed(vec({ rigor: 1, warmth: 3 }), vec(), { now: at(1), updatedAt: at(0) });
    expect(res.state.rigor).toBe(Number((2 ** (-1 / 60)).toFixed(10)));
    for (const axis of SOUL_AXES) {
      const v = res.state[axis];
      // 恒等：第 11 位起必须是 0（tidyAxis 的 10 位档），否则精度档又漂了。
      expect(v).toBe(Number(v.toFixed(10)));
      expect(v).toBeGreaterThanOrEqual(-1);
      expect(v).toBeLessThanOrEqual(1);
    }
    // 3 衰减一天仍在 1 以上 → 上界夹回 1。
    expect(res.state.warmth).toBe(1);
  });
});

describe("非有限值的轴：按中性 0 处理，不许被 clamp 写成 -1", () => {
  it("state 里一根 NaN 轴：结果是 0 且 sanitized=1（不是 -1）", () => {
    const broken = { ...vec(), rigor: Number.NaN };
    const res = decayTraitsTowardSeed(broken, vec(), { now: at(1), updatedAt: at(0) });
    // tidyAxis 走 clamp，而 clamp 对非有限值返回 lo(-1)——若不过 sanitize，这里会是 -1。
    expect(res.state.rigor).toBe(0);
    expect(res.state.rigor).not.toBe(-1);
    expect(res.sanitized).toBe(1);
    expect(res.applied).toBe(true);
  });

  it("seed 里一根 NaN 轴：同样按 0 处理并计数（否则 delta 变 NaN 又落回 -1）", () => {
    const brokenSeed = { ...vec(), warmth: Number.POSITIVE_INFINITY };
    const res = decayTraitsTowardSeed(vec({ warmth: 0.4 }), brokenSeed, { now: at(1), updatedAt: at(0) });
    expect(Number.isFinite(res.state.warmth)).toBe(true);
    expect(res.state.warmth).toBe(0.4);
    expect(res.sanitized).toBe(1);
  });

  it("时间判不出时也照样 sanitize（早退路径不许把 NaN 原样带出去）", () => {
    const res = decayTraitsTowardSeed({ ...vec(), agency: Number.NaN }, vec(), { now: "bad", updatedAt: at(0) });
    expect(res.applied).toBe(false);
    expect(Number.isFinite(res.state.agency)).toBe(true);
    expect(res.state.agency).toBe(0);
    expect(res.sanitized).toBe(1);
  });

  it("正常数据 sanitized 恒为 0（别把干净输入也当脏的）", () => {
    const res = decayTraitsTowardSeed(vec({ rigor: 0.2 }), vec(), { now: at(1), updatedAt: at(0) });
    expect(res.sanitized).toBe(0);
  });
});
