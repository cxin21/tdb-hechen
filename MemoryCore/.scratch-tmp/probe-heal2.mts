import { emptyMood, integrateMood, moodNeutralHealFactor } from "../src/core/soul/emotion.js";
const CFG = { moodHalfLifeHours: 48, emotionHalfLifeHours: 3 } as never;
const T0 = "2026-11-01T00:00:00.000Z";
const at = (h: number) => new Date(Date.parse(T0) + h * 3_600_000).toISOString();
const bad = { ...emptyMood(T0), valence: -0.7, baselineValence: -0.7, arousal: 0.3, baselineArousal: 0.3, dominance: 0.5, baselineDominance: 0.5, sampleCount: 5 } as never;
let m = bad; const marks: number[] = [6,12,25,30,35,95,365];
for (let h = 1; h <= 365*24; h++) { m = integrateMood(m, [], at(h), CFG); if (marks.includes(h/24)) console.log("day", h/24, "v", m.valence.toFixed(6), "bv", m.baselineValence.toFixed(6)); }
// 10min silent from bv=-0.7
const mm = integrateMood(bad, [], new Date(Date.parse(T0)+600000).toISOString(), CFG);
console.log("10min silent: bv", mm.baselineValence, "delta", Math.abs(mm.baselineValence - (-0.7)));
// evidence tick vs heal: 10 min with one strong positive event
const EV = [{ id:"p1", at: at(0), valence: 0.8, arousal: 0.6, dominance: 0.5, intensity: 1, halfLifeHours: 3, label:"warm", object:"他", source:"lexicon" }] as never;
const withEv = integrateMood(bad, EV, new Date(Date.parse(T0)+600000).toISOString(), CFG);
console.log("with evidence: bv", withEv.baselineValence, "delta", withEv.baselineValence - (-0.7));