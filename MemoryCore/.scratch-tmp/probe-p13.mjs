
import { integrateMood, emptyMood, baselineEmaAlpha, BASELINE_EMA_REF_HOURS } from "../src/core/soul/emotion.js";

const CFG = { moodHalfLifeHours: 48 };
const T0 = "2026-11-19T00:00:00.000Z";
const at = (h) => new Date(Date.parse(T0) + h * 3600_000).toISOString();
const ev = (id, atIso, v) => ({ id, at: atIso, object: "他", label: v < 0 ? "worry" : "warm", valence: v, arousal: 0.6, dominance: 0.5, intensity: 1, halfLifeHours: 3, appraisal: {}, source: "lexicon" });

// ---- A: 长空档放大 ----
const seed = { ...emptyMood(T0), valence: 0.48, baselineValence: 0.48, sampleCount: 3 };
for (const gapH of [1/6, 1, 6, 24, 168]) {
  const r = integrateMood(seed, [ev("e1", at(gapH), -0.6)], at(gapH), CFG);
  console.log("A gap", gapH.toFixed(2)+"h", "alpha=", (1 - Math.pow(1 - 0.02, gapH / (1/6))).toFixed(4), "bv", (r.baselineValence - 0.48).toFixed(6));
}

// ---- B: 同批 60 条事件，四种 tick 密度 ----
// 事件固定分布在 0..10h，每 10 分钟一条；tick 密度决定「一次喂几条」
const N = 60;
const events = [];
for (let i = 0; i < N; i++) events.push(ev("e"+i, at(i * (10 / N)), -0.7));
for (const perTick of [1, 2, 5, 10]) {
  let st = emptyMood(T0);
  let cursor = 0;
  // tick 时刻 = 每 perTick 条事件后的时刻
  for (let i = 0; i < N; i += perTick) {
    const batch = events.slice(i, i + perTick);
    const nowT = batch[batch.length - 1].at;
    st = integrateMood(st, batch, nowT, CFG);
  }
  // 最后空跑到 10h 末
  st = integrateMood(st, [], at(10), CFG);
  console.log("B perTick", perTick, "bv", st.baselineValence.toFixed(6), "v", st.valence.toFixed(6));
}

// ---- C: 有事件 tick 之间夹空 tick（同批事件、同一总时长）----
for (const tickMin of [1, 10, 60]) {
  let st = emptyMood(T0);
  const totalMin = 600;
  const step = tickMin / 60;
  const evsByIdx = new Map();
  for (const e of events) {
    const key = Math.round((Date.parse(e.at) - Date.parse(T0)) / (step * 3600_000));
    if (!evsByIdx.has(key)) evsByIdx.set(key, []);
    evsByIdx.get(key).push(e);
  }
  for (let k = 0; k * step <= 10 + 1e-9; k++) {
    st = integrateMood(st, evsByIdx.get(k) ?? [], at(k * step), CFG);
  }
  console.log("C tickMin", tickMin, "bv", st.baselineValence.toFixed(6), "v", st.valence.toFixed(6));
}
