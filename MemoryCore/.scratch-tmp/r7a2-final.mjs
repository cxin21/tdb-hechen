import { integrateMood, emptyMood, baselineToneOf, renderMoodLine, moodBiasLine } from "../src/core/soul/emotion.js";
const CFG = { moodHalfLifeHours: 48, emotionHalfLifeHours: 3 };
const T0 = Date.parse("2026-11-01T00:00:00.000Z");
const at = (h) => new Date(T0 + h * 3600000).toISOString();
const ev = (h, v, i = 0.8, hl = 3) => ({ id: "e" + h + "_" + v, at: at(h), valence: v, arousal: 0.5, dominance: 0.5, intensity: i, halfLifeHours: hl, label: "x", object: "o", source: "lexicon" });

// A. 5 天 x 20 条 -0.7，然后静默 365 天
let m = integrateMood(null, [], at(0), CFG);
for (let d = 0; d < 5; d++) { const batch = Array.from({ length: 20 }, (_, k) => ev(d * 24 + k * 0.5, -0.7)); m = integrateMood(m, batch, at(d * 24 + 23), CFG); }
console.log("A day5 v=" + m.valence.toFixed(6) + " bv=" + m.baselineValence.toFixed(6) + " n=" + m.sampleCount + " tone=" + baselineToneOf(m).text);
for (const d of [1, 7, 30, 90, 365]) { let x = m; for (let k = 0; k < d; k++) x = integrateMood(x, [], at(120 + k * 24), CFG); console.log("A +" + d + "d v=" + x.valence.toFixed(6) + " bv=" + x.baselineValence.toFixed(6) + " tone=" + baselineToneOf(x).text); }

// B. 单日 20 条 -0.7 后静默 365 天
let b = integrateMood(null, [], at(0), CFG);
b = integrateMood(b, Array.from({ length: 20 }, (_, k) => ev(k * 0.5, -0.7)), at(23), CFG);
console.log("B day1 v=" + b.valence.toFixed(6) + " bv=" + b.baselineValence.toFixed(6) + " n=" + b.sampleCount);
let b365 = b; for (let k = 0; k < 365; k++) b365 = integrateMood(b365, [], at(48 + k * 24), CFG);
console.log("B +365d v=" + b365.valence.toFixed(6) + " bv=" + b365.baselineValence.toFixed(6) + " tone=" + baselineToneOf(b365).text);

// C. 中性证据抹平所需条数
let c = b; let days = 0;
while (c.baselineValence < -0.02 && days < 400) { c = integrateMood(c, Array.from({ length: 20 }, (_, k) => ev(48 + days * 24 + k * 0.5, 0, 0.4)), at(48 + days * 24 + 23), CFG); days++; }
console.log("C need " + days + " days x20 = " + days * 20 + " neutral events after 20 bad; bv=" + c.baselineValence.toFixed(6));

// D. 节拍 A/B
const e3 = []; for (let d = 0; d < 3; d++) for (let k = 0; k < 20; k++) e3.push(ev(d * 24 + k * 0.5, -0.7));
let daily = integrateMood(null, [], at(0), CFG);
for (let d = 0; d < 3; d++) { const lo = d * 24, hi = d * 24 + 24; daily = integrateMood(daily, e3.filter(e => { const h = (Date.parse(e.at) - T0) / 3600000; return h >= lo && h < hi; }), at(hi), CFG); }
let dense = integrateMood(null, [], at(0), CFG);
for (let t = 1; t <= 3 * 144; t++) { const lo = (t - 1) / 6, hi = t / 6; dense = integrateMood(dense, e3.filter(e => { const h = (Date.parse(e.at) - T0) / 3600000; return h > lo && h <= hi; }), at(t / 6), CFG); }
console.log("D daily v=" + daily.valence.toFixed(6) + " bv=" + daily.baselineValence.toFixed(6));
console.log("D dense v=" + dense.valence.toFixed(6) + " bv=" + dense.baselineValence.toFixed(6) + "  delta_bv=" + Math.abs(daily.baselineValence - dense.baselineValence).toFixed(6));
console.log("D dense-noevent-ticks-skipped bv=" + dense.baselineValence.toFixed(6));

// D2. 只喂有事件的 tick（跳掉空 tick）
let sparse = integrateMood(null, [], at(0), CFG);
const ticks = []; for (let t = 1; t <= 3 * 144; t++) { const lo = (t - 1) / 6, hi = t / 6; const hits = e3.filter(e => { const h = (Date.parse(e.at) - T0) / 3600000; return h > lo && h <= hi; }); if (hits.length) ticks.push([hi, hits]); }
for (const [hi, hits] of ticks) sparse = integrateMood(sparse, hits, at(hi), CFG);
console.log("D2 event-only ticks(" + ticks.length + ") v=" + sparse.valence.toFixed(6) + " bv=" + sparse.baselineValence.toFixed(6));

// E. moodBiasLine
const flat = Object.assign(emptyMood(at(500)), { valence: 0.01, baselineValence: 0 });
const ep = { episodeId: "ep", object: "门禁", at: at(500) };
const mk = (o, i, v) => ({ object: o, intensity: i, valence: v, repaired: false });
console.log("E once ->", JSON.stringify(moodBiasLine(flat, { episode: ep, threshold: 0.15, hits: [mk("门禁", 0.5, -0.4)] })));
console.log("E recur2 ->", JSON.stringify(moodBiasLine(flat, { episode: ep, threshold: 0.15, hits: [mk("门禁", 0.5, -0.4), mk("门禁", 0.5, -0.4)] })));
for (const j of ["算了", "改吧", "可以了", "1ZH", "他"]) { const h = [mk(j, 0.8, -0.6), mk(j, 0.8, -0.6)]; const r = moodBiasLine(flat, { episode: Object.assign({}, ep, { object: j }), threshold: 0.15, hits: h }); console.log("E junk " + j + " -> " + JSON.stringify(r)); }

// F. tone 披露
for (const p of [[-0.55, -0.55], [-0.05, -0.05], [-0.29, -0.29], [0.44, 0.48], [0.55, 0.55]]) { const mm = Object.assign(emptyMood(at(0)), { valence: p[0], baselineValence: p[1], sampleCount: 50 }); console.log("F v=" + p[0] + " bv=" + p[1] + " tone=" + baselineToneOf(mm).text + " | line=" + JSON.stringify(renderMoodLine(mm))); }

// G. 情绪标签命中：24 类是否都在 pickTemplateRaw 可达（用生产 valence 集合驱动）
