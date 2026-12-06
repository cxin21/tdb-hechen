
import { moodBiasLine, isReusableAffectObject } from "../src/core/soul/emotion.js";
const hitsFor = (o, n, peak, repaired=false) => Array.from({length:n},(_,i)=>({episodeId:"e"+i, at:"2026-11-1"+(i+1)+"T00:00:00.000Z", object:o, intensity:peak, valence:-0.6, repaired}));
const deep = { valence: -0.9, baselineValence: -0.6967, sampleCount: 100 };   // dv=-0.20
const quiet = { valence: -0.6967, baselineValence: -0.6967, sampleCount: 100 }; // dv=0
const cases = [["门禁",1,0.6],["门禁",2,0.5],["门禁",1,0.75],["已织入 1 条",2,0.5],["什么时候用",1,0.75],["序列一致",2,0.5],["1ZH",2,0.9],["算了",2,0.9],["他",1,0.6],["他",2,0.6]];
for (const [o,n,p] of cases) {
  console.log(JSON.stringify(o), "n="+n, "peak="+p, "| deep(dv-0.20):", JSON.stringify(moodBiasLine(deep,{hits:hitsFor(o,n,p)})), "| quiet(dv0):", JSON.stringify(moodBiasLine(quiet,{hits:hitsFor(o,n,p)})));
}
