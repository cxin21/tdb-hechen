
import { EMOTION_LABELS } from "../src/core/soul/emotion.ts";
import * as E from "../src/core/soul/emotion.ts";
const fn = (E as any).pickTemplateRaw ?? (E as any).pickTemplate;
console.log("has pickTemplateRaw:", typeof (E as any).pickTemplateRaw, "pickTemplate:", typeof (E as any).pickTemplate);
const vals = [0, 0.15, 0.3, 0.5, 0.7, 0.9, 1];
const agencies = ["self", "other", "environment"];
const exposure = ["private", "public"];
const seen = new Map();
const keys = ["goalRelevance","expectationViolation","control","normCompatibility","achievement","violated","urgency","otherCost","resignation","affirmed"];
function* grid(depth, cur) {
  if (depth >= keys.length) { yield cur; return; }
  const k = keys[depth];
  if (k === "achievement" || k === "violated" || k === "urgency" || k === "otherCost" || k === "resignation" || k === "affirmed") {
    for (const b of [false, true]) yield* grid(depth + 1, { ...cur, [k]: b });
  } else {
    for (const v of vals) yield* grid(depth + 1, { ...cur, [k]: v });
  }
}
let n = 0;
for (const a of agencies) for (const ex of exposure) for (const base of grid(0, {})) {
  const appr = { ...base, agency: a, socialExposure: ex, selfCause: a === "self", otherCause: a === "other", selfFault: a === "self" && base.violated === true, otherBlame: a === "other" && base.violated === true };
  let t;
  try { t = fn(appr); } catch (e) { console.log("ERR", String(e).slice(0,80)); process.exit(1); }
  if (!t) continue;
  n++;
  seen.set(t.label, (seen.get(t.label) ?? 0) + 1);
}
console.log("vectors:", n, "labels hit:", seen.size, "/", EMOTION_LABELS.length);
const zero = EMOTION_LABELS.filter((l) => !seen.has(l));
console.log("never hit:", JSON.stringify(zero));
console.log("hits:", JSON.stringify([...seen.entries()].sort((x,y)=>y[1]-x[1])));
