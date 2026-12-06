
import { integrateMood, regulateMood } from "../src/core/soul/emotion.ts";
const cfg={moodHalfLifeHours:48};
const mk=(bv,v,at)=>({valence:v,arousal:0.45,dominance:0.5,baselineValence:bv,baselineArousal:0.44,baselineDominance:0.49,updatedAt:at,sampleCount:300});
const ev=(v,i,at,label="平静")=>({id:"e"+at,at,object:"某件事",label,valence:v,arousal:0.4,dominance:0.5,intensity:i,halfLifeHours:3});
const base="2026-11-20T00:00:00.000Z";
const addH=(iso,h)=>new Date(Date.parse(iso)+h*3600e3).toISOString();
// A: deviation -0.15 vs bv 0.48, silence 8.51h, then ONE neutral event (val=0, intensity=0.1)
for (const gap of [1/6, 1, 4.18, 8.51, 12.33, 18.12, 24, 36.74, 48]){
  const prev=mk(0.48, 0.33, base); // v-bv = -0.15
  const now=addH(base,gap);
  const m=regulateMood(integrateMood(prev,[ev(0,0.1,now)],now,cfg)).mood;
  console.log("gap="+gap+"h  one NEUTRAL event -> bv="+m.baselineValence.toFixed(4)+"  (Δbv="+(m.baselineValence-0.48).toFixed(4)+")  v="+m.valence.toFixed(4));
}
console.log("---");
// B: 365d silence then one bad event
{ const prev=mk(0.48,0.48,base); const now=addH(base,365*24); const m=regulateMood(integrateMood(prev,[ev(-0.6,0.8,now,"恼火")],now,cfg)).mood;
  console.log("365d silence + 1 bad event -> bv="+m.baselineValence.toFixed(4)+" v="+m.valence.toFixed(4));
  let mm=m; for(const h of [24,168,720,8760]){ mm=integrateMood(mm,[],addH(now,h),cfg); console.log("  +"+h+"h silence -> bv="+mm.baselineValence.toFixed(4)+" v="+mm.valence.toFixed(4)); } }
