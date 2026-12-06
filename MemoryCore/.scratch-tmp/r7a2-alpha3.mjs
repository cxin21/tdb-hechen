import { integrateMood, baselineEmaAlpha, baselineToneOf, renderMoodLine } from "../src/core/soul/emotion.ts";
const cfg = { moodHalfLifeHours: 48 };
const T0 = Date.parse("2026-11-01T00:00:00.000Z");
const mk = (at, v, i) => ({ id: "e" + at + v, at, valence: v, arousal: 0.6, intensity: i ?? 0.8, dominance: 0.3, halfLifeHours: 3, label: "恼火", appraisal: {}, object: "门禁", source: "appraisal", sample: true });
const base0 = { valence: 0.48, arousal: 0.44, baselineValence: 0.48, baselineArousal: 0.44, dominance: 0.5, baselineDominance: 0.5, updatedAt: new Date(T0).toISOString(), sampleCount: 320 };
console.log("=== A. 单个事件在长空档后能推动基线多少（起点 bv=0.48，事件 valence=-0.6 恼火）===");
for (const gap of [1/6, 0.5, 1, 2, 5, 10, 24, 48, 168, 8760]) {
  const at = new Date(T0 + gap * 3600000).toISOString();
  const alpha = 1 - Math.pow(1 - baselineEmaAlpha(gap), 1);
  const m = integrateMood(base0, [mk(at, -0.6)], at, cfg);
  console.log("gap=" + gap + "h alpha=" + alpha.toFixed(5) + " bv=" + m.baselineValence.toFixed(5) + " (dv_bv=" + (m.baselineValence - 0.48).toFixed(5) + ") v=" + m.valence.toFixed(5));
}
console.log("=== B. 365 天静默后一个坏事件 → 基线是否被一次性事件永久重设 ===");
{
  const at = new Date(T0 + 8760 * 3600000).toISOString();
  let m = integrateMood(base0, [mk(at, -0.6)], at, cfg);
  console.log("after 1 event: v=" + m.valence.toFixed(5) + " bv=" + m.baselineValence.toFixed(5) + " tone=" + JSON.stringify(baselineToneOf(m).text));
  for (const d of [1, 7, 30, 365]) {
    const at2 = new Date(Date.parse(at) + d * 86400000).toISOString();
    m = integrateMood(m, [], at2, cfg);
    console.log("  +" + d + "d silent: v=" + m.valence.toFixed(5) + " bv=" + m.baselineValence.toFixed(5) + " tone=" + JSON.stringify(baselineToneOf(m).text));
  }
}
console.log("=== C. 同样的单事件但 10 分钟节拍下（gap=1/6h）对照 ===");
{
  const at = new Date(T0 + (1/6) * 3600000).toISOString();
  let m = integrateMood(base0, [mk(at, -0.6)], at, cfg);
  console.log("gap=10min: v=" + m.valence.toFixed(5) + " bv=" + m.baselineValence.toFixed(5) + " dv_bv=" + (m.baselineValence - 0.48).toFixed(5));
}
console.log("=== D. 生产实测空档（4.18h/5.66h/70.63h/30.34h）下单个事件的 alpha ===");
for (const g of [4.18, 5.66, 8.51, 11.0, 16.13, 30.34, 70.63]) console.log("gap=" + g + "h alpha=" + (1 - Math.pow(1 - baselineEmaAlpha(g), 1)).toFixed(4));
