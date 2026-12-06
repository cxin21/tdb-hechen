
import { integrateMood, emptyMood, baselineToneOf, renderMoodLine, readMood, moodBiasLine, isReusableAffectObject, objectRecurrence } from "../src/core/soul/emotion.js";

const CFG = { moodHalfLifeHours: 48, emotionHalfLifeHours: 3 };
const T0 = Date.parse("2026-11-01T09:00:00.000Z");
const day = (n) => new Date(T0 + n * 86400000).toISOString();

function ev(i, at, valence, object = "他", label = "失望") {
  return {
    id: "e" + i, at, object, label,
    valence, arousal: 0.55, dominance: 0.4, intensity: 0.8,
    halfLifeHours: 3,
    appraisal: { goalRelevance: 0.8, expectationViolation: 0.7, control: 0.5, normCompatibility: 0.6, agency: "other" },
  };
}

let mood = emptyMood(day(0));
const log = [];
let k = 0;
for (let d = 0; d < 5; d++) {
  const evs = [];
  for (let j = 0; j < 20; j++) evs.push(ev(k++, new Date(T0 + d * 86400000 + (8 + j * 0.5) * 3600000).toISOString(), -0.7));
  mood = integrateMood(mood, evs, day(d + 1), CFG);
  log.push({ phase: "bad" + d, valence: mood.valence.toFixed(4), bv: mood.baselineValence.toFixed(4), sc: mood.sampleCount, tone: baselineToneOf(mood).text });
}
console.log("AFTER 5 BAD DAYS:", JSON.stringify({ valence: mood.valence, bv: mood.baselineValence, sc: mood.sampleCount }));
for (let d = 6; d <= 370; d++) {
  mood = integrateMood(mood, [], day(d), CFG);
  if ([6, 7, 8, 10, 12, 15, 20, 30, 60, 90, 180, 365, 370].includes(d)) {
    log.push({ phase: "silent" + d, valence: mood.valence.toFixed(4), bv: mood.baselineValence.toFixed(4), sc: mood.sampleCount, tone: baselineToneOf(mood).text });
  }
}
for (const r of log) console.log(JSON.stringify(r));
console.log("FINAL:", JSON.stringify({ valence: mood.valence, bv: mood.baselineValence, sc: mood.sampleCount }));
console.log("FINAL tone:", JSON.stringify(baselineToneOf(mood)));
console.log("FINAL moodline:", renderMoodLine(mood));
