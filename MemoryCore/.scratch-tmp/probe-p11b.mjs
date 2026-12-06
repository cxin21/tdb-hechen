import { emptyMood, integrateMood, moodNeutralHealFactor } from "../src/core/soul/emotion.js";
const T0 = "2026-11-01T00:00:00.000Z";
const base0 = 0.48;
const mk = (now: string) => ({ ...emptyMood(T0), valence: base0, baselineValence: base0, arousal: 0.5, baselineArousal: 0.5, sampleCount: 3, updatedAt: T0 });
const ev = (now: string) => ({ id: "e1", at: now, object: "x", label: "失望", valence: -0.6, arousal: 0.6, intensity: 0.8, halfLifeHours: 48, appraisal: {} as any });
for (const h of [1/6, 1, 6, 24, 168]) {
  const now = new Date(Date.parse(T0) + h * 3600_000).toISOString();
  const m = integrateMood(mk(now) as any, [ev(now)] as any, now, { moodHalfLifeHours: 48 });
  const healedBase = base0 * moodNeutralHealFactor(h);
  console.log(h.toFixed(3), "bv", m.baselineValence.toFixed(9), "healedBase", healedBase.toFixed(9), "evidenceLeg", (m.baselineValence - healedBase).toFixed(9), "v", m.valence.toFixed(9));
}
