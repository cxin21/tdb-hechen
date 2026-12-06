/**
 * 阶段 1.5 / D3：同一串刺激打到两种人格，心境曲线是否可判读地分开。
 *
 * 为什么要有这个脚本：判据 2 要求「连续负面后下拉、正面后回升」，D3 要求「两条曲线在
 * 幅度/衰减/恢复上不同」。此前半衰期是常量，两个人格必然同曲线 —— 那一版 D3 只能记 FAIL。
 * 本轮把 moodHalfLifeScale 接进 worker 之后，曲线差异变成可计算、可复现的读数，
 * 这个脚本就是它的证据：不调 LLM、不写库，只跑 integrateMood（生产同一个函数）。
 *
 * 用法：node --import tsx scripts/persona-d3-curve.mjs [--out=../.scratch/soul-fulltest/x.json]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { emptyMood, integrateMood, normalizeMoodHalfLife } from "../src/core/soul/emotion.js";
import { SEED_LABELS, seedStateFromSeeds } from "../src/core/soul/traits.js";
import { moodHalfLifeScale, temperamentFromState } from "../src/core/soul/temperament.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argOut = process.argv.find((a) => a.startsWith("--out="));
const OUT = argOut ? path.resolve(HERE, argOut.slice(6)) : path.resolve(HERE, "../.scratch/soul-fulltest/persona-d3-curve.json");

const PERSONAS = {
  cold: { name: "冷冽", traits: [["冷淡", 0.35], ["直接", 0.3], ["守界", 0.2], ["果断", 0.15]] },
  sweet: { name: "甜豆", traits: [["温和", 0.3], ["体贴", 0.3], ["幽默", 0.2], ["好奇", 0.2]] },
};
const BASE_HALF_LIFE = 48;
const START = Date.parse("2026-11-23T00:00:00.000Z");
const HOUR = 3_600_000;
const TICK_HOURS = 1;
const TOTAL_HOURS = 96;
// 5 次负面（第 0–4 小时各一条），24 小时后 3 次正面（第 24–26 小时）
const STIMULI = [
  ...Array.from({ length: 5 }, (_, i) => ({ atHour: i, label: "恼火", valence: -0.55, arousal: 0.68, dominance: 0.55, intensity: 0.85 })),
  ...Array.from({ length: 3 }, (_, i) => ({ atHour: 24 + i, label: "踏实", valence: 0.42, arousal: 0.28, dominance: 0.6, intensity: 0.8 })),
];

function seedState(persona) {
  const seeds = persona.traits.map(([label, weight]) => {
    const seed = SEED_LABELS.find((s) => s.label === label);
    if (!seed) throw new Error("unknown seed label " + label);
    return { label, weight, direction: seed.direction };
  });
  return seedStateFromSeeds(seeds);
}

function run(personaKey) {
  const persona = PERSONAS[personaKey];
  const axis = seedState(persona);
  const params = temperamentFromState(axis);
  let mood = emptyMood(new Date(START).toISOString(), { valence: 0, arousal: 0.3 });
  const cfg = { moodHalfLifeHours: BASE_HALF_LIFE };
  const curve = [];
  for (let h = 0; h <= TOTAL_HOURS; h += TICK_HOURS) {
    const now = new Date(START + h * HOUR).toISOString();
    const events = STIMULI.filter((s) => s.atHour === h).map((s) => ({
      at: now,
      label: s.label,
      valence: s.valence,
      arousal: s.arousal,
      dominance: s.dominance,
      intensity: s.intensity,
      halfLifeHours: 6,
      object: "评审",
    }));
    // 与 worker.ts 同序：先按「上一轮心境 × 本轮人格」算有效半衰期，再拿它进积分。
    const scale = moodHalfLifeScale(mood, params);
    const halfLife = normalizeMoodHalfLife(BASE_HALF_LIFE * scale);
    mood = integrateMood(mood, events, now, { ...cfg, moodHalfLifeHours: halfLife });
    curve.push({
      h,
      valence: Number(mood.valence.toFixed(4)),
      arousal: Number(mood.arousal.toFixed(4)),
      baselineValence: Number(mood.baselineValence.toFixed(4)),
      dv: Number((mood.valence - mood.baselineValence).toFixed(4)),
      halfLife,
      scale,
      direction: params.direction,
      sentenceMax: params.sentenceMax,
    });
  }
  const negPhase = curve.filter((p) => p.h <= 23);
  const minDv = negPhase.reduce((a, b) => (b.dv < a.dv ? b : a));
  const afterRecovery = curve.filter((p) => p.h >= 24);
  const maxDvAfter = afterRecovery.reduce((a, b) => (b.dv > a.dv ? b : a));
  // 负峰之后「回到基线 ±0.05 以内」所需小时数（不回升就算未恢复）
  const peakH = minDv.h;
  let recoveredAt = null;
  for (const p of curve.filter((q) => q.h > peakH)) {
    if (Math.abs(p.dv) <= 0.05) { recoveredAt = p.h; break; }
  }
  return {
    persona: personaKey,
    axis,
    params,
    summary: {
      minDv: minDv.dv,
      minDvAtHour: minDv.h,
      hoursToRecoverAfterPeak: recoveredAt === null ? null : recoveredAt - peakH,
      maxDvAfterPositive: maxDvAfter.dv,
      maxDvAfterPositiveAtHour: maxDvAfter.h,
      halfLifeRange: [Math.min(...curve.map((p) => p.halfLife)), Math.max(...curve.map((p) => p.halfLife))],
    },
    curve,
  };
}

const cold = run("cold");
const sweet = run("sweet");
const paired = cold.curve.map((p, i) => ({
  h: p.h,
  coldDv: p.dv,
  sweetDv: sweet.curve[i].dv,
  delta: Number((p.dv - sweet.curve[i].dv).toFixed(4)),
  coldHalfLife: p.halfLife,
  sweetHalfLife: sweet.curve[i].halfLife,
}));
const maxAbsDelta = paired.reduce((a, b) => (Math.abs(b.delta) > Math.abs(a.delta) ? b : a));
const result = {
  at: new Date().toISOString(),
  stimulus: { negative: 5, positive: 3, negativeHours: [0, 4], positiveHours: [24, 26], tickHours: TICK_HOURS, totalHours: TOTAL_HOURS, baseHalfLifeHours: BASE_HALF_LIFE },
  cold: { summary: cold.summary, params: { direction: cold.params.direction, sentenceMax: cold.params.sentenceMax, noBuffer: cold.params.noBuffer, soften: cold.params.soften } },
  sweet: { summary: sweet.summary, params: { direction: sweet.params.direction, sentenceMax: sweet.params.sentenceMax, noBuffer: sweet.params.noBuffer, soften: sweet.params.soften } },
  delta: { maxAbsDelta, minDvDiff: Number((cold.summary.minDv - sweet.summary.minDv).toFixed(4)), recoverDiff: cold.summary.hoursToRecoverAfterPeak !== null && sweet.summary.hoursToRecoverAfterPeak !== null ? cold.summary.hoursToRecoverAfterPeak - sweet.summary.hoursToRecoverAfterPeak : null },
  identicalCurves: paired.every((p) => p.delta === 0),
  paired,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
const csv = ["h,coldDv,sweetDv,delta,coldHalfLife,sweetHalfLife", ...paired.map((p) => [p.h, p.coldDv, p.sweetDv, p.delta, p.coldHalfLife, p.sweetHalfLife].join(","))].join("\n");
fs.writeFileSync(OUT.replace(/\.json$/, ".csv"), csv);
console.log(JSON.stringify({ out: OUT, cold: result.cold, sweet: result.sweet, delta: result.delta, identicalCurves: result.identicalCurves }, null, 2));
