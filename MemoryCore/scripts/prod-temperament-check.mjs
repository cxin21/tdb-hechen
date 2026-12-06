
import { seedStateFromSeeds, SOUL_AXES } from "../src/core/soul/traits.ts";
import { temperamentFromState, temperamentLine, TEMPERAMENT_THRESHOLD } from "../src/core/soul/temperament.ts";
import { normalizeSeedWeights } from "../src/core/soul/agent-profile.ts";
const sets = {
  "青禾(prod agt-3i8k22f496)": [{label:"严谨",weight:0.4},{label:"迷糊",weight:0.25},{label:"好奇",weight:0.2},{label:"守界",weight:0.15}],
  "审墨(prod agt-fa0u5mi7x4)": [{label:"严谨",weight:0.4},{label:"守界",weight:0.3},{label:"直接",weight:0.2},{label:"稳",weight:0.1}],
  "default-hechen(no persona)": [],
};
for (const [name, traits] of Object.entries(sets)) {
  const st = seedStateFromSeeds(normalizeSeedWeights(traits));
  const p = temperamentFromState(st);
  console.log(name, "STATE", JSON.stringify(Object.fromEntries(SOUL_AXES.map(a=>[a,+(st[a]===undefined?0:st[a].toFixed(3))]))));
  console.log("   params", JSON.stringify(p), "line:", temperamentLine(p));
}
console.log("THRESHOLD", TEMPERAMENT_THRESHOLD);
