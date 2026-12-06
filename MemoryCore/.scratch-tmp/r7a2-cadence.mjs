
import { integrateMood } from "file:///D:/TDB/td-agemem/MemoryCore/src/core/soul/emotion.ts";
const base = { valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, dominance: 0.5, baselineDominance: 0.5, sampleCount: 0, updatedAt: new Date("2026-11-01T00:00:00Z"), moodHalfLifeHours: 48 };
const ev = (t, v) => ({ valence: v, arousal: 0.6, intensity: 0.8, halfLifeHours: 3, at: t, label: "恼火", object: "x" });
function run(label, ticks) {
  let st = { ...base };
  for (const t of ticks) st = integrateMood(st, t.events, t.now);
  console.log(label + " -> v=" + st.valence.toFixed(6) + " bv=" + st.baselineValence.toFixed(6) + " n=" + st.sampleCount);
}
// case 1: 3 days x 20 events, one tick per day (dt=24h)
const t1 = [];
for (let d = 0; d < 3; d++) {
  const now = new Date(Date.UTC(2026, 10, 2 + d, 0, 0, 0));
  const evs = [];
  for (let i = 0; i < 20; i++) evs.push(ev(new Date(now.getTime() - (20 - i) * 60 * 1000), -0.7));
  t1.push({ now, events: evs });
}
run("CASE1 daily-tick (20 events in one tick, dt=24h)", t1);
// case 2: same 20 events/day but delivered in 20 ticks of 72min each (dt=1.2h), no empty ticks
const t2 = [];
for (let d = 0; d < 3; d++) {
  for (let i = 0; i < 20; i++) {
    const now = new Date(Date.UTC(2026, 10, 2 + d, 0, 0, 0) + (i + 1) * 72 * 60 * 1000);
    t2.push({ now, events: [ev(new Date(now.getTime() - 60 * 1000), -0.7)] });
  }
}
run("CASE2 20 ticks/day (1 event each, dt=1.2h)", t2);
// case 3: same as case2 but with empty ticks every 10min in between
const t3 = [];
for (let d = 0; d < 3; d++) {
  for (let k = 1; k <= 144; k++) {
    const now = new Date(Date.UTC(2026, 10, 2 + d, 0, 0, 0) + k * 10 * 60 * 1000);
    const hasEvent = k % 7 === 0;
    t3.push({ now, events: hasEvent ? [ev(new Date(now.getTime() - 60 * 1000), -0.7)] : [] });
  }
}
run("CASE3 10min ticks, event every 70min (dt=10min)", t3);
