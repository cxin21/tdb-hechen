
import { isReusableAffectObject, moodBiasLine, decayedIntensity, moodDecayFactor, objectRecurrence } from "../src/core/soul/emotion.js";
const mood = { valence: -0.9, baselineValence: -0.6967, sampleCount: 100 };
const hitsFor = (o, n, peak) => Array.from({length:n},(_,i)=>({episodeId:"e"+i, at:"2026-11-19T00:00:00.000Z", object:o, intensity:peak, valence:-0.6, repaired:i===0}));
for (const [o,n,peak] of [["已织入 1 条",1,0.6],["已织入 1 条",2,0.6],["什么时候用",1,0.75],["序列一致",2,0.5],["1ZH",2,0.5],["门禁",2,0.5],["算了",2,0.5]])
  console.log("bias", JSON.stringify(o), "n="+n, "peak="+peak, "->", JSON.stringify(moodBiasLine(mood, {hits:hitsFor(o,n,peak)})));
const quiet = { valence: -0.6967, baselineValence: -0.6967, sampleCount: 100 };
console.log("bias_quiet_1hit", JSON.stringify(moodBiasLine(quiet, {hits:hitsFor("门禁",1,0.6)})));
console.log("bias_quiet_2hit", JSON.stringify(moodBiasLine(quiet, {hits:hitsFor("门禁",2,0.6)})));
const ev = { id:"x", at:"2026-11-20T10:00:00.000Z", object:"门禁", label:"恼火", valence:-0.6, arousal:0.6, dominance:0.5, intensity:0.8, halfLifeHours:3 };
for (const h of [0, 1, 1.5, 3, 6]) {
  const now = new Date(Date.parse(ev.at) + h*3600000).toISOString();
  const manual = 0.8 * Math.pow(2, -h/3);
  const got = decayedIntensity(ev, now);
  console.log("decay h="+h, "fn="+got.toFixed(9), "manual="+manual.toFixed(9), "match="+(Math.abs(got-manual)<1e-12));
}
console.log("moodDecay 12h/48h", moodDecayFactor(48, "2026-11-20T00:00:00Z", "2026-11-20T12:00:00Z").toFixed(9), "manual", Math.pow(2,-12/48).toFixed(9));
