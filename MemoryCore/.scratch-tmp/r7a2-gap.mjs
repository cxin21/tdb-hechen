
import { integrateMood, baselineToneOf, decayedIntensity } from "../src/core/soul/emotion.ts";
const cfg = { moodHalfLifeHours: 48 };
const mk = (t,v) => ({ valence:v, arousal:0.6, intensity:0.8, halfLifeHours:3, at:t, label:"恼火", object:"X", dominance:0.5, id:"e"+Math.random() });
function run(gapHours, nEvents) {
  const t0 = Date.parse("2026-01-01T00:00:00.000Z");
  let st = { valence:0.48, arousal:0.44, baselineValence:0.48, baselineArousal:0.44, dominance:0.5, baselineDominance:0.5, sampleCount:300, updatedAt:new Date(t0).toISOString(), moodHalfLifeHours:48 };
  // silence gap, then nEvents at the end
  const t1 = t0 + gapHours*3600e3;
  const evs = Array.from({length:nEvents},(_,i)=>mk(new Date(t1 - (nEvents-1-i)*60000).toISOString(), -0.7));
  st = integrateMood(st, evs, new Date(t1).toISOString(), cfg);
  console.log("gap="+gapHours+"h n="+nEvents+" -> v="+st.valence.toFixed(4)+" bv="+st.baselineValence.toFixed(4)+" dv(bv shift)="+(st.baselineValence-0.48).toFixed(4)+" tone="+baselineToneOf(st).text);
}
for (const gap of [1/6, 1, 6, 24, 48, 70.63, 168]) for (const n of [1,2]) run(gap, n);
