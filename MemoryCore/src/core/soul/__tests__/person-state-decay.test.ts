/**
 * person_state 的时间回淡：态度会随时间朝 0.5 基线回淡，而不是只增不减。
 *
 * 判据（为什么这几条必须红/绿）：
 *  - 衰减只在时间跨度上起作用：同刻（age=0）必须与「关掉衰减」逐位一致，
 *    证明它没有偷偷改动当期数值，只改历史分量的重量。
 *  - 半衰期是 120 天：整批时刻前移 120 天 → 偏离量恰好减半；前移 360 天 → 剩 1/8。
 *  - 近因主导：1 天前的证据必须显著压过 300 天前的同一条（比例 = 2^(-299/120)）。
 *  - 幂等：同一 evidenceId 重复摄入不翻倍（同一 now 下重放逐位相等）。
 *  - 不可解析的时刻按 age=0 处理（宁可算热，不静默丢证据）。
 *  - 不压成 0：十年不联系回到 0.5 中性基线，不是「完全没有信任」（0）。
 */
import { describe, expect, it } from "vitest";
import {
  PERSON_STATE_HALF_LIFE_DAYS,
  decayPersonStateAxes,
  derivePersonState,
  personStateAgeDays,
  personStateDecayWeight,
} from "../person-state.js";
import type { SoulEpisode } from "../types.js";
import type { SoulPersonStateRow } from "../../store/soul-event-types.js";

const HE = "p_he";
const NOW = "2026-11-10T03:00:00.000Z";
const DAY_MS = 86_400_000;

function daysAgo(days: number): string {
  return new Date(Date.parse(NOW) - days * DAY_MS).toISOString();
}

/** trust:up（信任 +0.08、尊重 +0.03）的最小事件：数值干净，便于做「精确减半」断言。 */
function ep(over: Partial<SoulEpisode> = {}): SoulEpisode {
  return {
    episodeId: "ep-1",
    at: NOW,
    day: "2026-11-10",
    kind: "correction",
    title: "纠正：门禁",
    object: "门禁",
    participants: ["何晨", "assistant"],
    userStance: "这个你自己决定",
    agentStance: "",
    cost: "",
    outcome: "",
    valence: 0.3,
    arousal: 0.5,
    intensity: 0.5,
    evidenceIds: ["l0-1"],
    sessionId: "s1",
    quote: null,
    affectSource: "none",
    persons: [HE],
    ...over,
  };
}

function previous(over: Partial<SoulPersonStateRow> = {}): SoulPersonStateRow {
  return {
    person_key: HE,
    team_id: "t1",
    user_id: "u1",
    agent_id: "a1",
    trust: 0.5,
    affinity: 0.5,
    respect: 0.5,
    obligation: 0.5,
    boundaries_json: "{}",
    model_json: "{}",
    last_interaction_at: NOW,
    evidence_event_ids_json: "[]",
    confidence: 0.5,
    updated_at: NOW,
    ...over,
  };
}

/** 四轴打包成可比较的元组（顺序固定，避免 toEqual 的键序噪声；Insert 形状的轴是可选的，缺省按 0）。 */
function axesOf(state: {
  trust?: number;
  affinity?: number;
  respect?: number;
  obligation?: number;
}): number[] {
  return [state.trust ?? 0, state.affinity ?? 0, state.respect ?? 0, state.obligation ?? 0];
}

const TRUST = 0;
const RESPECT = 2;

describe("person_state 时间回淡：常量与权重", () => {
  it("半衰期常量 = 120 天（关系比情绪 48h 慢、比性格稳态快）", () => {
    expect(PERSON_STATE_HALF_LIFE_DAYS).toBe(120);
  });

  it("权重公式：age=0 → 1；age=H → 0.5；age=3H → 1/8；关掉衰减 → 1", () => {
    expect(personStateDecayWeight(0)).toBe(1);
    expect(personStateDecayWeight(-5)).toBe(1);
    expect(personStateDecayWeight(PERSON_STATE_HALF_LIFE_DAYS)).toBe(0.5);
    expect(personStateDecayWeight(PERSON_STATE_HALF_LIFE_DAYS * 3)).toBe(0.125);
    expect(personStateDecayWeight(Number.NaN)).toBe(1);
    expect(personStateDecayWeight(1000, Number.POSITIVE_INFINITY)).toBe(1);
    expect(personStateDecayWeight(1000, 0)).toBe(1);
  });
});

describe("person_state 时间回淡：与「不衰减」的边界", () => {
  it("a) 全部 episode 都在同一时刻 → 与 halfLife=Infinity 逐位一致（衰减不动当期数值）", () => {
    const withDecay = derivePersonState({ personKey: HE, previous: null, episodes: [ep()], now: NOW });
    const noDecay = derivePersonState({ personKey: HE, previous: null, episodes: [ep()], now: NOW, halfLifeDays: Infinity });
    expect(withDecay).not.toBeNull();
    expect(noDecay).not.toBeNull();
    expect(axesOf(withDecay!.state)).toEqual(axesOf(noDecay!.state));
    // 逐位（===），不是「近似相等」：age=0 的权重必须恰是 1。
    for (const i of [0, 1, 2, 3]) {
      expect(axesOf(withDecay!.state)[i]).toBe(axesOf(noDecay!.state)[i]);
    }
    expect(withDecay!.state.trust).toBe(0.58);
    expect(withDecay!.state.respect).toBe(0.53);
  });

  it("a2) 同一天但早 3 小时 → 权重 0.9993，四轴与不衰减的差 < 1e-3（同日近似不变）", () => {
    const withDecay = derivePersonState({ personKey: HE, previous: null, episodes: [ep({ at: daysAgo(3 / 24) })], now: NOW });
    const noDecay = derivePersonState({
      personKey: HE,
      previous: null,
      episodes: [ep({ at: daysAgo(3 / 24) })],
      now: NOW,
      halfLifeDays: Infinity,
    });
    expect(personStateDecayWeight(3 / 24)).toBeGreaterThan(0.999);
    for (const i of [0, 1, 2, 3]) {
      expect(Math.abs(axesOf(withDecay!.state)[i] - axesOf(noDecay!.state)[i])).toBeLessThan(1e-3);
    }
  });

  it("f) 时刻不可解析 → 当作 age=0（宁可算热，不静默丢证据）", () => {
    expect(personStateAgeDays("not-a-date", NOW)).toBe(0);
    expect(personStateAgeDays("", NOW)).toBe(0);
    expect(personStateAgeDays(NOW, "not-a-date")).toBe(0);
    const bad = derivePersonState({ personKey: HE, previous: null, episodes: [ep({ at: "not-a-date" })], now: NOW });
    const fresh = derivePersonState({ personKey: HE, previous: null, episodes: [ep({ at: NOW })], now: NOW });
    expect(axesOf(bad!.state)).toEqual(axesOf(fresh!.state));
    expect(bad!.state.trust).toBe(0.58);
    // 证据仍然被记下（不会被后续 tick 反复重放）。
    expect(bad!.state.evidence_event_ids_json).toBe(JSON.stringify(["ep-1"]));
  });
});

describe("person_state 时间回淡：半衰期", () => {
  it("b) 整批时刻前移 120 天（一个半衰期）→ 四轴偏离量恰好减半", () => {
    const fresh = derivePersonState({ personKey: HE, previous: null, episodes: [ep({ at: NOW })], now: NOW });
    const old = derivePersonState({ personKey: HE, previous: null, episodes: [ep({ at: daysAgo(120) })], now: NOW });
    // 权重恰为 0.5（不是「近似」）。
    expect(personStateDecayWeight(personStateAgeDays(daysAgo(120), NOW))).toBe(0.5);
    // trust/respect 从 0.5 基线抬起的量：0.08 / 0.03 → 0.04 / 0.015。
    expect(old!.state.trust).toBe(0.54);
    expect(old!.state.respect).toBe(0.515);
    expect(old!.state.affinity).toBe(0.5);
    expect(old!.state.obligation).toBe(0.5);
    // 偏离量精确减半（轴锚在 0.5 中性基线上，所以减半的是「偏离量」；
    // 若连 0.5 基线也减半，等于把「没有任何证据」也算成 -50% 信任，语义不成立）。
    expect(axesOf(old!.state)[TRUST] - 0.5).toBeCloseTo((axesOf(fresh!.state)[TRUST] - 0.5) / 2, 10);
    expect(axesOf(old!.state)[RESPECT] - 0.5).toBeCloseTo((axesOf(fresh!.state)[RESPECT] - 0.5) / 2, 10);
  });

  it("c) 前移 360 天（三个半衰期）→ 只剩 1/8", () => {
    const old = derivePersonState({ personKey: HE, previous: null, episodes: [ep({ at: daysAgo(360) })], now: NOW });
    expect(personStateDecayWeight(personStateAgeDays(daysAgo(360), NOW))).toBe(0.125);
    expect(old!.state.trust).toBe(0.51);
    expect(old!.state.respect).toBeCloseTo(0.50375, 4);
    expect(axesOf(old!.state)[TRUST] - 0.5).toBeCloseTo(0.08 / 8, 10);
  });

  it("d) 1 天前 + 300 天前 → 近期那条主导（远期/近期 = 2^(-299/120) ≈ 17.8%）", () => {
    const out = derivePersonState({
      personKey: HE,
      previous: null,
      episodes: [ep({ episodeId: "ep-old", at: daysAgo(300) }), ep({ episodeId: "ep-recent", at: daysAgo(1) })],
      now: NOW,
    });
    const wRecent = personStateDecayWeight(personStateAgeDays(daysAgo(1), NOW));
    const wOld = personStateDecayWeight(personStateAgeDays(daysAgo(300), NOW));
    const ratio = wOld / wRecent;
    expect(ratio).toBeCloseTo(Math.pow(2, -299 / 120), 9);
    expect(ratio).toBeLessThan(0.2);
    // 近期主导：近期贡献 > 远期贡献 × 5。
    expect(wRecent).toBeGreaterThan(wOld * 5);
    // 两条同向证据叠加后的真实数值（远期那条只加了约 18%）。
    expect(out!.state.trust).toBeCloseTo(0.5 + 0.08 * (wRecent + wOld), 3);
  });

  it("d2) 720 天（六个半衰期）对 1 天 → 远期贡献 < 近期的 4%", () => {
    const ratio =
      personStateDecayWeight(personStateAgeDays(daysAgo(720), NOW)) /
      personStateDecayWeight(personStateAgeDays(daysAgo(1), NOW));
    expect(ratio).toBeCloseTo(Math.pow(2, -719 / 120), 9);
    expect(ratio).toBeLessThan(0.04);
  });
});

describe("person_state 时间回淡：增量落库路径", () => {
  it("e) 幂等：同一 evidenceId 重复摄入不翻倍（同一 now 下重放逐位相等）", () => {
    const first = derivePersonState({ personKey: HE, previous: null, episodes: [ep()], now: NOW });
    const replay = derivePersonState({ personKey: HE, previous: previous({ ...first!.state, team_id: "t1", user_id: "u1", agent_id: "a1" }), episodes: [ep()], now: NOW });
    expect(replay!.events).toEqual([]);
    expect(axesOf(replay!.state)).toEqual(axesOf(first!.state));
    // 再放 120 天（一个半衰期）：只回淡一次，不因为进过两次 evidence 而双倍（双倍会是 0.52）。
    const later = derivePersonState({
      personKey: HE,
      previous: previous({ ...replay!.state, team_id: "t1", user_id: "u1", agent_id: "a1" }),
      episodes: [ep()],
      now: daysAgo(-120),
    });
    expect(later!.events).toEqual([]);
    expect(later!.state.trust).toBe(0.54);
  });

  it("已落库状态在叠加新证据前先回淡：120 天前的 0.58 → 0.54", () => {
    const out = derivePersonState({
      personKey: HE,
      previous: previous({ trust: 0.58, respect: 0.53, evidence_event_ids_json: JSON.stringify(["ep-1"]), updated_at: daysAgo(120) }),
      episodes: [ep()],
      now: NOW,
    });
    expect(out!.state.trust).toBe(0.54);
    expect(out!.state.respect).toBe(0.515);
    expect(out!.events).toEqual([]);
  });

  it("回淡可组合：两次 60 天 == 一次 120 天（不会二次衰减）", () => {
    const oneStep = decayPersonStateAxes({ trust: 0.9, affinity: 0.1, respect: 0.7, obligation: 0.5 }, 120);
    const twoStep = decayPersonStateAxes(decayPersonStateAxes({ trust: 0.9, affinity: 0.1, respect: 0.7, obligation: 0.5 }, 60), 60);
    for (const axis of ["trust", "affinity", "respect", "obligation"] as const) {
      expect(twoStep[axis]).toBeCloseTo(oneStep[axis], 4);
    }
  });

  it("previous.updated_at 不可解析 → 不回淡（宁可算热，不静默折价）", () => {
    const out = derivePersonState({
      personKey: HE,
      previous: previous({ trust: 0.58, evidence_event_ids_json: JSON.stringify(["ep-1"]), updated_at: "not-a-date" }),
      episodes: [ep()],
      now: NOW,
    });
    expect(out!.state.trust).toBe(0.58);
  });

  it("不压成 0：十年不联系回到 0.5 中性基线，而不是 0", () => {
    const out = derivePersonState({
      personKey: HE,
      previous: previous({ trust: 0.95, affinity: 0.05, evidence_event_ids_json: JSON.stringify(["ep-1"]), updated_at: daysAgo(3650) }),
      episodes: [ep()],
      now: NOW,
    });
    // 只断言「收敛到中性基线附近」，不断言逐位等于 0.5：回淡保留 1e-10 精度，
    // 十年 2^-30.4 ≈ 7e-10 的残留会让 0.95 停在 0.5000000003——精确 0.5 要靠 4 位小数
    // 四舍五入才有，而那会把回淡量化停摆（见 g）。
    expect(out!.state.trust).toBeCloseTo(0.5, 6);
    expect(out!.state.affinity).toBeCloseTo(0.5, 6);
    expect(out!.state.trust).toBeGreaterThan(0);
  });

  it("负向轴同样回淡：0.1 在四个半衰期后 → 0.475（朝 0.5 收，而不是继续往下）", () => {
    const out = decayPersonStateAxes({ trust: 0.1, affinity: 0.5, respect: 0.5, obligation: 0.5 }, 480);
    expect(out.trust).toBe(0.475);
  });

  it("g) 高频 tick 不会把回淡量化掉：每 10 分钟回淡一次，120 天后仍 ≈ 一次 120 天", () => {
    // 回归栅栏：回淡若沿用到写入路径的 4 位小数四舍五入，每 tick 的变化量（0.08 偏差
    // 每小时只掉 1.9e-5 < 5e-5 舍入阈值）会被舍回原值，0.58 在 10 分钟/1 小时 tick 下
    // 永远停在 0.58——回淡静默失效。维护 tick 就是 10 分钟/1 小时量级，所以这条必须守住。
    let axes = { trust: 0.58, affinity: 0.5, respect: 0.5, obligation: 0.5 };
    const tickDays = 10 / 1440;
    for (let i = 0; i < (120 * 1440) / 10; i += 1) axes = decayPersonStateAxes(axes, tickDays);
    expect(axes.trust).toBeCloseTo(0.54, 4);
    const oneShot = decayPersonStateAxes({ trust: 0.58, affinity: 0.5, respect: 0.5, obligation: 0.5 }, 120);
    expect(axes.trust).toBeCloseTo(oneShot.trust, 6);
  });

  it("仍保留归属规则与无 episode 行为：0 个 / ≥2 个人不归属，无事件返回 null", () => {
    expect(derivePersonState({ personKey: HE, previous: null, episodes: [ep({ persons: [] })], now: NOW })).toBeNull();
    expect(derivePersonState({ personKey: HE, previous: null, episodes: [ep({ persons: [HE, "p_other"] })], now: NOW })).toBeNull();
    expect(derivePersonState({ personKey: HE, previous: null, episodes: [], now: NOW })).toBeNull();
    expect(
      derivePersonState({ personKey: "p_nobody", previous: null, episodes: [ep({ at: daysAgo(400) })], now: NOW }),
    ).toBeNull();
  });
});
