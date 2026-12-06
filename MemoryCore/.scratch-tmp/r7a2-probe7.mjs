
import { integrateMood, emptyMood, baselineToneOf } from "../src/core/soul/emotion.js";
const CFG = { moodHalfLifeHours: 48 };
const T0 = Date.parse("2026-11-01T09:00:00.000Z");
const at = (ms) => new Date(ms).toISOString();
const mkEv = (id, ms, v) => ({ id, at: at(ms), object: "门禁", label: "失望", valence: v, arousal: 0.55, dominance: 0.4, intensity: 0.8, halfLifeHours: 3, appraisal: {} });
const eventsAt = (d, j) => T0 + d * 86400000 + (9 + j * 0.5) * 3600000;

// --- 1) 同一段输入、两种节拍：每日一次 tick vs 10 分钟一次 tick
function runDaily() {
  let m = emptyMood(at(T0));
  for (let d = 0; d < 3; d++) {
    const evs = Array.from({length: 20}, (_, j) => mkEv("d"+d+"_"+j, eventsAt(d, j), -0.7));
    m = integrateMood(m, evs, at(T0 + (d + 1) * 86400000), CFG);
  }
  return m;
}
function runFine() {
  let m = emptyMood(at(T0));
  const all = [];
  for (let d = 0; d < 3; d++) for (let j = 0; j < 20; j++) all.push(mkEv("d"+d+"_"+j, eventsAt(d, j), -0.7));
  const start = T0, end = T0 + 3 * 86400000;
  for (let t = start + 600000; t <= end; t += 600000) {
    const due = all.filter(e => Date.parse(e.at) <= t && Date.parse(e.at) > t - 600000);
    m = integrateMood(m, due, at(t), CFG);
  }
  return m;
}
const A = runDaily(), B = runFine();
console.log("CADENCE daily", JSON.stringify({v:+A.valence.toFixed(4), bv:+A.baselineValence.toFixed(4), sc:A.sampleCount}));
console.log("CADENCE fine10min", JSON.stringify({v:+B.valence.toFixed(4), bv:+B.baselineValence.toFixed(4), sc:B.sampleCount}));
console.log("CADENCE delta_bv", +(A.baselineValence - B.baselineValence).toFixed(4));

// --- 2) 单日 20 条坏事件（daily tick）后静默 365 天
let C = integrateMood(emptyMood(at(T0)), Array.from({length:20},(_,j)=>mkEv("s_"+j, eventsAt(0,j), -0.7)), at(T0+86400000), CFG);
console.log("SINGLE_BAD_DAY day1", JSON.stringify({v:+C.valence.toFixed(4), bv:+C.baselineValence.toFixed(4), tone: baselineToneOf(C).text}));
for (const gap of [1, 30, 365]) {
  let cur = { ...C };
  let t = T0 + 86400000;
  const steps = gap; // 每日一次 tick，无事件
  for (let i = 0; i < steps; i++) { t += 86400000; cur = integrateMood(cur, [], at(t), CFG); }
  console.log("SINGLE_BAD_DAY silent", gap + "d", JSON.stringify({v:+cur.valence.toFixed(4), bv:+cur.baselineValence.toFixed(4), sc:cur.sampleCount, tone: baselineToneOf(cur).text}));
}

// --- 3) 一条事件单独进一次 tick（最短暴露）
const one = integrateMood(emptyMood(at(T0)), [mkEv("one", T0, -1)], at(T0 + 600000), CFG);
console.log("ONE_EVENT_10min", JSON.stringify({v:+one.valence.toFixed(4), bv:+one.baselineValence.toFixed(4)}));
const one24 = integrateMood(emptyMood(at(T0)), [mkEv("one", T0, -1)], at(T0 + 86400000), CFG);
console.log("ONE_EVENT_24h", JSON.stringify({v:+one24.valence.toFixed(4), bv:+one24.baselineValence.toFixed(4)}));
