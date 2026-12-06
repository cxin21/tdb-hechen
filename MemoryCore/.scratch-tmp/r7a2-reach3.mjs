
import { appraiseEmotion } from "../src/core/soul/emotion.ts";
const cases = {
  "愧疚 self+violated+private": { agency: "self", socialExposure: "private", selfCause: true, selfFault: true, violated: true, goalRelevance: 0.8, expectationViolation: 0.8, control: 0.5, normCompatibility: 0.2 },
  "委屈 other+violated+exculpated": { agency: "other", socialExposure: "private", otherCause: true, otherBlame: false, exculpated: true, violated: true, goalRelevance: 0.8, expectationViolation: 0.8, control: 0.7, normCompatibility: 0.5 },
  "安心 relief": { agency: "self", socialExposure: "private", violated: false, expectationViolation: 0.6, control: 0.8, goalRelevance: 0.5, normCompatibility: 1 },
  "自豪 public+achievement+goalHit": { agency: "self", socialExposure: "public", achievement: true, violated: false, goalRelevance: 0.9, control: 0.8, normCompatibility: 1, expectationViolation: 0.2 },
  "烦躁 otherCause+control-high": { agency: "other", socialExposure: "private", otherCause: true, otherBlame: true, violated: true, goalRelevance: 0.6, control: 0.7, normCompatibility: 0.5 },
  "欣慰 achievement+goal": { agency: "self", socialExposure: "private", achievement: true, violated: false, goalRelevance: 0.9, expectationViolation: 0.3, control: 0.7, normCompatibility: 1 },
};
for (const [k, v] of Object.entries(cases)) {
  const e = appraiseEmotion({ at: "2026-11-20T00:00:00.000Z", object: "x", appraisal: v });
  console.log(k, "->", e.label, "v=", e.valence, "int=", e.intensity.toFixed(3));
}
// emotionFromSignal 通道的标签分布（生产 sig- 事件都走这条）
const sigVals = [];
for (let v = -1; v <= 1.0001; v += 0.05) {
  const r = appraiseEmotion({ at: "2026-11-20T00:00:00.000Z", object: "", appraisal: { goalRelevance: Math.abs(v), expectationViolation: 0, control: 0.5, normCompatibility: 1, agency: "self" } });
  sigVals.push(r.label);
}
console.log("emotionFromSignal labels:", JSON.stringify([...new Set(sigVals)]));
