
import { moodBiasLine, isReusableAffectObject } from "../src/core/soul/emotion.js";
const base = { valence: 0.5, arousal: 0.4, baselineValence: 0.5, baselineArousal: 0.4, updatedAt: "2026-11-20T10:00:00.000Z" };
const hits2 = [
  { object: "算了", intensity: 0.4, at: "2026-11-18T08:00:00.000Z", repaired: false },
  { object: "算了", intensity: 0.4, at: "2026-11-18T09:00:00.000Z", repaired: false },
];
const out = {
  dvZero_noHits: moodBiasLine(base, { episode: { object: "算了", valence: -0.5 }, threshold: 0.15 }),
  dvZero_withHits: moodBiasLine(base, { episode: { object: "算了", valence: -0.5 }, threshold: 0.15, hits: hits2 as any }),
  dvNeg40_noHits: moodBiasLine({ ...base, valence: 0.1 }, { episode: { object: "算了", valence: -0.5 }, threshold: 0.15 }),
  pronoun: moodBiasLine(base, { episode: { object: "他", valence: -0.5 }, threshold: 0.15, hits: [{ object: "他", intensity: 0.5, at: "2026-11-18T01:00:00.000Z", repaired: false }] as any }),
  reusability: Object.fromEntries(["算了", "另外", "他", "改吧", "1ZH", "不行啊", "可以了", "等下", "灵魂", "取向层"].map((s) => [s, isReusableAffectObject(s)])),
};
console.log(JSON.stringify(out, null, 1));
