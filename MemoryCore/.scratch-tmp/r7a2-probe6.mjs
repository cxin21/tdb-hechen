
import { moodBiasLine } from "../src/core/soul/emotion.js";
const hitsFor = (o, n, peak, repaired=false) => Array.from({length:n},(_,i)=>({episodeId:"e"+i, at:"2026-11-1"+(i+1)+"T00:00:00.000Z", object:o, intensity:peak, valence:-0.6, repaired}));
const deep = { valence: -0.9, baselineValence: -0.6967, sampleCount: 100 };
const quiet = { valence: -0.6967, baselineValence: -0.6967, sampleCount: 100 };
const mild = { valence: -0.75, baselineValence: -0.6967, sampleCount: 100 };
for (const [o,n,p] of [["门禁",1,0.6],["门禁",2,0.5],["门禁",1,0.75],["已织入 1 条",2,0.5],["什么时候用",1,0.75],["序列一致",2,0.5],["1ZH",2,0.9],["算了",2,0.9],["他",1,0.6],["他",2,0.6]])
  console.log(JSON.stringify(o), "n="+n, "pk="+p, "| deep:", JSON.stringify(moodBiasLine(deep,{episode:{object:o,valence:-0.6},hits:hitsFor(o,n,p)})), "| mild(dv-0.053):", JSON.stringify(moodBiasLine(mild,{episode:{object:o,valence:-0.6},hits:hitsFor(o,n,p)})), "| quiet:", JSON.stringify(moodBiasLine(quiet,{episode:{object:o,valence:-0.6},hits:hitsFor(o,n,p)})));
