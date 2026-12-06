
import { integrateMood, emptyMood, baselineToneOf, renderMoodLine, readMood, moodBiasLine, isReusableAffectObject } from "../src/core/soul/emotion.js";
const CFG = { moodHalfLifeHours: 48 };
const T0 = Date.parse("2026-11-01T09:00:00.000Z");
const at = (ms) => new Date(ms).toISOString();
const ev = (id, ms, valence, object = "他", label = "失望", intensity = 0.8) => ({
  id, at: at(ms), object, label, valence, arousal: 0.55, dominance: 0.4, intensity, halfLifeHours: 3,
  appraisal: { goalRelevance: 0.8, expectationViolation: 0.7, control: 0.5, normCompatibility: 0.6, agency: "other" },
});
// ---- A: 5 bad days then NORMAL activity days (20 events/day, valence +0.15, intensity 0.4)
function dayEvents(baseMs, d, valence, intensity) {
  const out = [];
  for (let j = 0; j < 20; j++) out.push(ev("e" + d + "_" + j, baseMs + d * 86400000 + (8 + j * 0.5) * 3600000, valence, "他", "失望", intensity));
  return out;
}
let m = emptyMood(at(T0));
for (let d = 0; d < 5; d++) m = integrateMood(m, dayEvents(T0, d, -0.7, 0.8), at(T0 + (d + 1) * 86400000), CFG);
console.log("A0 after5bad", JSON.stringify({ v: +m.valence.toFixed(4), bv: +m.baselineValence.toFixed(4) }));
for (let d = 5; d < 30; d++) {
  m = integrateMood(m, dayEvents(T0, d, 0.15, 0.4), at(T0 + (d + 1) * 86400000), CFG);
  if ([6, 7, 8, 10, 14, 20, 29].includes(d)) console.log("A_normal" + (d - 4), JSON.stringify({ v: +m.valence.toFixed(4), bv: +m.baselineValence.toFixed(4), tone: baselineToneOf(m).text }));
}
// ---- B: same but future events are NEUTRAL valence 0
let n = emptyMood(at(T0));
for (let d = 0; d < 5; d++) n = integrateMood(n, dayEvents(T0, d, -0.7, 0.8), at(T0 + (d + 1) * 86400000), CFG);
for (let d = 5; d < 20; d++) {
  n = integrateMood(n, dayEvents(T0, d, 0, 0.4), at(T0 + (d + 1) * 86400000), CFG);
  if ([6, 7, 8, 10, 15, 19].includes(d)) console.log("B_neutral" + (d - 4), JSON.stringify({ v: +n.valence.toFixed(4), bv: +n.baselineValence.toFixed(4), tone: baselineToneOf(n).text }));
}
// ---- C: 10-min tick cadence, silence only (no events) for 1 day then 1 event
let c = emptyMood(at(T0));
for (let d = 0; d < 5; d++) c = integrateMood(c, dayEvents(T0, d, -0.7, 0.8), at(T0 + (d + 1) * 86400000), CFG);
const base = T0 + 5 * 86400000;
let t = base;
for (let i = 0; i < 144; i++) { t += 600000; c = integrateMood(c, [], at(t), CFG); }
console.log("C_after1day_silence", JSON.stringify({ v: +c.valence.toFixed(4), bv: +c.baselineValence.toFixed(4), sc: c.sampleCount }));
// ---- D: renderMoodLine with live emotion at low baseline
const lowMood = { ...c, valence: -0.6971, baselineValence: -0.6967, sampleCount: 100 };
console.log("D_line_no_emotion", JSON.stringify(renderMoodLine(lowMood)));
console.log("D_line_with_emotion", JSON.stringify(renderMoodLine(lowMood, { emotion: { object: "门禁", label: "失望", effectiveIntensity: 0.5 } })));
const neutralAbs = { ...lowMood, valence: 0.55, baselineValence: 0.55 };
console.log("D_line_high_no_emotion", JSON.stringify(renderMoodLine(neutralAbs)));
console.log("D_readMood_dv0", JSON.stringify(readMood(lowMood).phrase), JSON.stringify(baselineToneOf(lowMood)));
// ---- E: production objects that actually leaked into bias lines
const leaked = ["/to-spec 请先规划整体设计方案", "修改后/修改前", "已织入 1 条", "我计划在用户安装新包后", "什么时候用", "@重新连接 IDEA 的 MCP 你先看看这个", "序列一致", "被当面指出不对", "单测逻辑接入已启动服务", "算了", "插件自留的四个 MCP 工具分工为", "我的工作风格", "我在对话中说明自己是审墨"];
for (const o of leaked) console.log("E_obj", JSON.stringify(o), isReusableAffectObject(o));
console.log("E_bias_leaked", JSON.stringify(moodBiasLine({ ...lowMood, valence: -0.9, baselineValence: -0.6967 }, { object: "修改后/修改前", hits: [{ episodeId: "x", at: at(base), object: "修改后/修改前", intensity: 0.6, valence: -0.6, repaired: false }] })));
