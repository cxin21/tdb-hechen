import { emptyMood, integrateMood, baselineEmaAlphaForCount } from "../src/core/soul/emotion.js";
const T0 = "2026-11-19T00:00:00.000Z";
const at = (m: number) => new Date(Date.parse(T0) + m * 60000).toISOString();
const CFG = { moodHalfLifeHours: 48, emotionHalfLifeHours: 3 } as any;
const eventAt = () => ({ id: "p1", at: T0, valence: -0.7, arousal: 0.5, dominance: 0.5, intensity: 1, halfLifeHours: 24, label: "worry", object: "他", source: "lexicon" } as any);
const seed = integrateMood(null as any, [] as any, T0, CFG);
const base: any = { ...seed, valence: 0.6, baselineValence: 0.5, sampleCount: 3 };
for (const gap of [10, 60, 360, 1440, 10080]) {
  const we = integrateMood(base, [{ ...eventAt(), valence: -0.6 }] as any, at(gap), CFG);
  const ho = integrateMood(base, [] as any, at(gap), CFG);
  console.log(gap, "we", we.baselineValence.toFixed(9), "ho", ho.baselineValence.toFixed(9), "leg", (we.baselineValence - ho.baselineValence).toFixed(9));
}
console.log("alpha1", baselineEmaAlphaForCount(1), "target-bv", -0.6 - 0.5);
