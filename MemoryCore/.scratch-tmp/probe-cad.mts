import { emptyMood, integrateMood, moodNeutralHealFactor, baselineEmaAlphaForCount } from "../src/core/soul/emotion.js";
const T0 = "2026-11-01T00:00:00.000Z";
const CFG = { moodHalfLifeHours: 48 };
const at = (min: number) => new Date(Date.parse(T0) + min * 60000).toISOString();
const ev = (id: string, t: string, v = -0.6) => ({ id, at: t, object: "他", label: "worry", valence: v, arousal: 0.5, intensity: 0.6, halfLifeHours: 48, appraisal: {} as any });

// --- P1-1: shift with 1 event vs no event, per gap
const seed = integrateMood(null as any, [] as any, T0, CFG);
const base: any = { ...seed, valence: 0.6, baselineValence: 0.5, sampleCount: 3 };
console.log("--- P1-1 gap: shiftWithEvent, healOnlyShift, evidenceLeg");
for (const gap of [10, 60, 360, 1440, 10080]) {
  const withEv = integrateMood(base, [ev("p1", T0)] as any, at(gap), CFG);
  const noEv = integrateMood(base, [] as any, at(gap), CFG);
  console.log(gap, "w", (withEv.baselineValence - base.baselineValence).toFixed(9), "h", (noEv.baselineValence - base.baselineValence).toFixed(9), "leg", (withEv.baselineValence - noEv.baselineValence).toFixed(9), "alpha", baselineEmaAlphaForCount(1));
}

// --- P1-3: 60 events at 1/10/60 min ticks
const TOTAL = 60, spanMin = 600;
const events = Array.from({ length: TOTAL }, (_, i) => ev("b" + i, at(Math.round((i * spanMin) / (TOTAL - 1)))));
const run = (tickMin: number) => {
  let mood: any = seed, cursor = 0;
  for (let m = tickMin; m <= spanMin; m += tickMin) {
    const batch = events.filter((e) => {
      const t = (Date.parse(e.at) - Date.parse(T0)) / 60000;
      return t > cursor && t <= m;
    });
    cursor = m;
    mood = integrateMood(mood, batch as any, at(m), CFG);
  }
  return mood;
};
const d1 = run(1), d10 = run(10), d60 = run(60);
console.log("--- P1-3 bv", d1.baselineValence.toFixed(9), d10.baselineValence.toFixed(9), d60.baselineValence.toFixed(9));
console.log("   |d1-d10|", Math.abs(d1.baselineValence - d10.baselineValence).toExponential(3), "|d60-d10|", Math.abs(d60.baselineValence - d10.baselineValence).toExponential(3));
