
import { appraiseEmotion, EMOTION_LABELS } from "../src/core/soul/emotion.ts";
const vals = [0, 0.15, 0.3, 0.5, 0.7, 0.9, 1];
const agencies = ["self", "other", "environment"];
const exposures = ["private", "public"];
const boolKeys = ["achievement", "violated", "urgency", "otherCost", "resignation", "affirmed"];
const numKeys = ["goalRelevance", "expectationViolation", "control", "normCompatibility"];
const seen = new Map();
function* combos(i, cur) {
  if (i >= numKeys.length) { yield cur; return; }
  for (const v of vals) yield* combos(i + 1, Object.assign({}, cur, { [numKeys[i]]: v }));
}
let n = 0;
function evalVec(agency, ex, base, flags) {
  const appr = Object.assign({}, base, flags, { agency, socialExposure: ex });
  let e;
  try { e = appraiseEmotion({ at: "2026-11-20T00:00:00.000Z", object: "x", appraisal: appr }); }
  catch (err) { return null; }
  n++;
  const k = e.label;
  seen.set(k, (seen.get(k) || 0) + 1);
  return k;
}
const flagSpace = [];
for (const b of boolKeys) {
  // build full boolean power set across 6 keys via recursive enumeration in flags
}
function* boolGrid(j, cur) {
  if (j >= boolKeys.length) { yield cur; return; }
  for (const b of [false, true]) yield* boolGrid(j + 1, Object.assign({}, cur, { [boolKeys[j]]: b }));
}
const flagSets = [...boolGrid(0, {})];
console.log("flagSets", flagSets.length);
for (const agency of agencies) for (const ex of exposures) for (const flags of flagSets) for (const base of combos(0, {})) {
  evalVec(agency, ex, base, flags);
}
console.log("vectors:", n, "labels hit:", seen.size, "/", EMOTION_LABELS.length);
console.log("never hit:", JSON.stringify(EMOTION_LABELS.filter((l) => !seen.has(l))));
console.log("hits:", JSON.stringify([...seen.entries()].sort((a,b)=>b[1]-a[1])));
