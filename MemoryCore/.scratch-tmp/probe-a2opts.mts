import { baselineToneOf, decayedIntensity, emptyMood, integrateMood } from "../src/core/soul/emotion.js";

const CFG = { moodHalfLifeHours: 48, emotionHalfLifeHours: 3 } as never;
const START = "2026-01-01T00:00:00.000Z";
const t0 = Date.parse(START);
const iso = (ms: number) => new Date(ms).toISOString();

function ev(atMs: number, v = -0.7) {
  return { id: "e" + atMs, at: iso(atMs), valence: v, arousal: 0.6, dominance: 0.5, intensity: 1, halfLifeHours: 3, label: "worry", object: "门禁", source: "lexicon" } as never;
}

/** 忠实复制 integrateMood 的数学，只加 heal 变体，用于对比方案。 */
function step(prev: any, events: any[], nowMs: number, heal: { mode: "none" | "both" | "baseline" | "silence-baseline"; halfLifeH: number }) {
  const now = iso(nowMs);
  const base = prev ?? emptyMood(now);
  const dtHours = Math.max(0, (nowMs - Date.parse(base.updatedAt)) / 3600000);
  const priorWeight = Math.pow(2, -dtHours / 48);
  const priorValence = base.baselineValence + (base.valence - base.baselineValence) * priorWeight;
  let wSum = priorWeight, vSum = priorValence * priorWeight;
  for (const e of events) { const w = decayedIntensity(e, now); if (w <= 0) continue; wSum += w; vSum += e.valence * w; }
  let nextValence = Math.max(-1, Math.min(1, wSum > 0 ? vSum / wSum : base.baselineValence));
  let bv = base.baselineValence;
  if (events.length > 0) {
    const refHours = 1 / 6, alphaRef = 0.02;
    const a0 = dtHours > 0 ? 1 - Math.pow(1 - alphaRef, (dtHours / events.length) / refHours) : 0;
    const emaAlpha = 1 - Math.pow(1 - a0, events.length);
    bv = bv + emaAlpha * (nextValence - bv);
  }
  // heal：向中性 0 收缩。both 同时收缩 valence 与 baseline（保 dv），baseline 只收缩基线。
  const f = Math.pow(2, -dtHours / heal.halfLifeH);
  if (heal.mode === "both") { nextValence *= f; bv *= f; }
  else if (heal.mode === "baseline") { bv *= f; }
  else if (heal.mode === "silence-baseline" && events.length === 0) { bv *= f; }
  return { valence: nextValence, baselineValence: bv, arousal: 0.5, dominance: 0.5, updatedAt: now, sampleCount: (base.sampleCount ?? 0) + events.length };
}

function run(heal: any, badDays = 5, perDay = 20, silenceDays = 365) {
  let m: any = null;
  const mark: Record<string, string> = {};
  // 坏日子：每 30 分钟一 tick，事件按 20 条/天铺开
  for (let d = 0; d < badDays; d++) {
    for (let tick = 0; tick < 48; tick++) {
      const nowMs = t0 + d * 86400000 + tick * 1800000;
      const batch = tick % 48 < perDay ? [ev(nowMs - 60000)] : [];
      // 简化：把 perDay 条事件平均摊到前 perDay 个 tick
      m = step(m, (tick < perDay ? [ev(nowMs - 60000)] : []), nowMs, heal);
    }
  }
  mark["badEnd"] = `v=${m.valence.toFixed(4)} bv=${m.baselineValence.toFixed(4)} ${baselineToneOf(m).text}`;
  // 静默期：每小时一 tick
  let daysToCalm = -1;
  for (let h = 1; h <= silenceDays * 24; h++) {
    const nowMs = t0 + badDays * 86400000 + h * 3600000;
    m = step(m, [], nowMs, heal);
    if (daysToCalm < 0 && Math.abs(m.valence) < 0.3 && Math.abs(m.baselineValence) < 0.3) daysToCalm = h / 24;
    if (h === 24) mark["day6"] = `v=${m.valence.toFixed(4)} bv=${m.baselineValence.toFixed(4)} ${baselineToneOf(m).text}`;
    if (h === 24 * 7) mark["day12"] = `v=${m.valence.toFixed(4)} bv=${m.baselineValence.toFixed(4)} ${baselineToneOf(m).text}`;
    if (h === 24 * 30) mark["day35"] = `v=${m.valence.toFixed(4)} bv=${m.baselineValence.toFixed(4)} ${baselineToneOf(m).text}`;
    if (h === 24 * 90) mark["day95"] = `v=${m.valence.toFixed(4)} bv=${m.baselineValence.toFixed(4)} ${baselineToneOf(m).text}`;
  }
  mark["final365"] = `v=${m.valence.toFixed(4)} bv=${m.baselineValence.toFixed(4)} ${baselineToneOf(m).text}`;
  mark["脱离<0.3所需天数"] = daysToCalm < 0 ? "365 天内没回到 0.3 内" : daysToCalm.toFixed(1);
  return mark;
}

const variants: [string, any][] = [
  ["现状（不 heal）", { mode: "none", halfLifeH: 1e9 }],
  ["both 21d", { mode: "both", halfLifeH: 21 * 24 }],
  ["both 30d", { mode: "both", halfLifeH: 30 * 24 }],
  ["baseline 21d", { mode: "baseline", halfLifeH: 21 * 24 }],
  ["silence-baseline 21d", { mode: "silence-baseline", halfLifeH: 21 * 24 }],
];
for (const [name, heal] of variants) {
  const r = run(heal);
  console.log("=== " + name);
  for (const k of ["badEnd", "day6", "day12", "day35", "day95", "final365", "脱离<0.3所需天数"]) console.log("  " + k + ": " + r[k]);
}
