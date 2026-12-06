
import { integrateMood, baselineToneOf, renderMoodLine } from "file:///D:/TDB/td-agemem/MemoryCore/src/core/soul/emotion.ts";
const cfg = { moodHalfLifeHours: 48 };
const ev = (t, v) => ({ valence: v, arousal: 0.6, intensity: 0.8, halfLifeHours: 3, at: t, label: "恼火", object: "x", dominance: 0.5 });
const base = () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, dominance: 0.5, baselineDominance: 0.5, sampleCount: 0, updatedAt: "2026-11-01T00:00:00.000Z", moodHalfLifeHours: 48 });
function run(label, ticks) {
  let st = base();
  for (const t of ticks) st = integrateMood(st, t.events, t.now, cfg);
  const tone = baselineToneOf({ valence: st.valence, arousal: st.arousal, baselineValence: st.baselineValence, baselineArousal: st.baselineArousal, sampleCount: st.sampleCount, moodHalfLifeHours: 48 });
  console.log(label + " -> v=" + st.valence.toFixed(6) + " bv=" + st.baselineValence.toFixed(6) + " n=" + st.sampleCount);
  console.log("   tone=" + JSON.stringify(tone));
}
// 60 events over 3 days, all valence -0.7. Three cadences, same total events + same wall-clock span.
// (1) one tick per day, 20 events each
const t1 = [];
for (let d = 0; d < 3; d++) {
  const now = new Date(Date.UTC(2026, 10, 2 + d, 0, 0, 0)).toISOString();
  const evs = [];
  for (let i = 0; i < 20; i++) evs.push(ev(new Date(Date.parse(now) - (20 - i) * 60 * 1000).toISOString(), -0.7));
  t1.push({ now, events: evs });
}
run("(1) 1 tick/day, 20 ev/tick", t1);
// (2) 20 ticks/day spaced 72min, 1 event each (no empty ticks)
const t2 = [];
for (let d = 0; d < 3; d++) {
  for (let i = 0; i < 20; i++) {
    const now = new Date(Date.UTC(2026, 10, 2 + d, 0, 0, 0) + (i + 1) * 72 * 60 * 1000).toISOString();
    t2.push({ now, events: [ev(new Date(Date.parse(now) - 60 * 1000).toISOString(), -0.7)] });
  }
}
run("(2) 20 ticks/day, 1 ev/tick", t2);
// (3) 10-min ticks all day, 1 event every 72min (144 ticks/day, 20 event-bearing)
const t3 = [];
for (let d = 0; d < 3; d++) {
  for (let k = 1; k <= 144; k++) {
    const now = new Date(Date.UTC(2026, 10, 2 + d, 0, 0, 0) + k * 10 * 60 * 1000).toISOString();
    const hasEv = k % 7 === 0 && (k / 7) <= 20;
    t3.push({ now, events: hasEv ? [ev(new Date(Date.parse(now) - 60 * 1000).toISOString(), -0.7)] : [] });
  }
}
run("(3) 10min ticks, 1 ev/72min", t3);
// (4) production-like: sparse events hours apart, 10-min ticks, 20 events/day at irregular gaps
const t4 = [];
{
  const start = Date.UTC(2026, 10, 2, 0, 0, 0);
  const evTimes = [];
  for (let d = 0; d < 3; d++) for (let i = 0; i < 20; i++) evTimes.push(start + d * 86400000 + i * 3600000 + 60000);
  evTimes.sort((a, b) => a - b);
  let ei = 0;
  for (let k = 1; k <= 3 * 144; k++) {
    const nowMs = start + k * 600000;
    const evs = [];
    while (ei < evTimes.length && evTimes[ei] <= nowMs) { evs.push(ev(new Date(evTimes[ei]).toISOString(), -0.7)); ei++; }
    t4.push({ now: new Date(nowMs).toISOString(), events: evs });
  }
}
run("(4) 10min ticks, events 1h apart", t4);
