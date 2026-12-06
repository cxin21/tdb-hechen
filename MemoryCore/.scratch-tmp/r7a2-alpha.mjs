
import { integrateMood } from "../src/core/soul/emotion.ts";
const cfg = { moodHalfLifeHours: 48 };
function one(gapHours, valence, intensity) {
  const t0 = Date.parse("2026-01-01T00:00:00.000Z");
  const mk = (v,i,at) => ({ id:"e", at, valence:v, arousal:0.5, intensity:i, dominance:0.5, halfLifeHours:3, label:"x", appraisal:{}, object:"obj", source:"appraisal", sample:true });
  // seed a neutral empty mood at t0
  let m = integrateMood(null, [], new Date(t0).toISOString(), cfg, { valence:0, arousal:0.3 });
  const bv0 = m.baselineValence;
  const at = new Date(t0 + gapHours*3600000).toISOString();
  m = integrateMood(m, [mk(valence, intensity, at)], at, cfg, { valence:0, arousal:0.3 });
  return { gapHours, dv: m.valence, bv: m.baselineValence, shift: m.baselineValence - bv0 };
}
for (const g of [1/6, 0.5, 1, 2, 5, 10, 24, 48]) console.log(JSON.stringify(one(g, -0.7, 0.8)));
