import { emptyMood, integrateMood, moodNeutralHealFactor } from "../src/core/soul/emotion.js";
const T0 = "2026-11-19T00:00:00.000Z";
const at = (m: number) => new Date(Date.parse(T0) + m * 60000).toISOString();
const CFG = { moodHalfLifeHours: 48, emotionHalfLifeHours: 3 } as never;
const EVENT = [{ id: "e1", at: T0, valence: -0.9, arousal: 0.7, dominance: 0.5, intensity: 1, halfLifeHours: 3, label: "worry", object: "他", source: "lexicon" }] as never;
const seed = integrateMood(null, EVENT, T0, CFG);
const sparse = integrateMood(seed, [], at(10), CFG);
let dense = seed; for (let i = 1; i <= 10; i++) dense = integrateMood(dense, [], at(i), CFG);
console.log("seed.bv", seed.baselineValence, "sparse.bv", sparse.baselineValence, "diff", Math.abs(sparse.baselineValence-seed.baselineValence));
console.log("dense.bv", dense.baselineValence, "diff", Math.abs(dense.baselineValence-seed.baselineValence));
console.log("seed.v", seed.valence, "sparse.v", sparse.valence);
const d1 = 2 ** (-0.75); // 72h @48h halfLife
console.log("72h ratio expect", (2 ** (-1.5)) * moodNeutralHealFactor(72));