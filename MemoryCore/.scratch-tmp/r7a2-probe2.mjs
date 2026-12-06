
import { baselineToneOf, moodBiasLine, isReusableAffectObject, objectRecurrence, integrateMood, emptyMood, MOOD_TONE_LEVEL_MIN, baselineEmaAlpha, BASELINE_EMA_REF_HOURS } from "../src/core/soul/emotion.js";

const moodAt = (v, bv) => ({ valence: v, arousal: 0.3, baselineValence: bv, baselineArousal: 0.3, updatedAt: "2026-11-20T00:00:00.000Z", sampleCount: 10 });
console.log("== item2: 绝对水位 ==");
console.log("MOOD_TONE_LEVEL_MIN =", MOOD_TONE_LEVEL_MIN);
for (const [v,bv] of [[-0.55,-0.55],[-0.05,-0.05],[-0.05,0.0],[-0.75,-0.75],[0.0,0.0],[-0.3,-0.3],[-0.29,-0.29]]) {
  console.log("v=" + v + " bv=" + bv + " ->", JSON.stringify(baselineToneOf(moodAt(v,bv))));
}
console.log("sampleCount=0 ->", JSON.stringify(baselineToneOf({ valence: -0.8, baselineValence: -0.8, sampleCount: 0 })));

console.log("\n== item3: moodBiasLine ==");
const down = moodAt(-0.4, 0.0);      // dev = -0.4
const flat = moodAt(-0.05, 0.0);     // dev = -0.05
const ep = (obj) => ({ object: obj, valence: -0.5 });
const H = (obj, n, intensity = 0.5, repaired = false, at = "2026-11-01T00:00:00Z") =>
  Array.from({length:n}, (_,i) => ({ object: obj, intensity, valence: -0.5, repaired, at }));
console.log("A 一次性旧账(1 hit, flat mood):", JSON.stringify(moodBiasLine(flat, { episode: ep("门禁"), threshold: 0.15, hits: H("门禁",1) })));
console.log("A2 一次性旧账(1 hit, down mood):", JSON.stringify(moodBiasLine(down, { episode: ep("门禁"), threshold: 0.15, hits: H("门禁",1) })));
console.log("B 真复发(2 hits, flat mood):", JSON.stringify(moodBiasLine(flat, { episode: ep("门禁"), threshold: 0.15, hits: H("门禁",2) })));
console.log("C 单次高峰 peak=0.75 (flat):", JSON.stringify(moodBiasLine(flat, { episode: ep("门禁"), threshold: 0.15, hits: H("门禁",1,0.75) })));
console.log("D 单次 peak=0.5 (flat):", JSON.stringify(moodBiasLine(flat, { episode: ep("门禁"), threshold: 0.15, hits: H("门禁",1,0.5) })));
console.log("E flat, no hits:", JSON.stringify(moodBiasLine(flat, { episode: ep("门禁"), threshold: 0.15 })));
console.log("F down 0.4, no hits:", JSON.stringify(moodBiasLine(down, { episode: ep("门禁"), threshold: 0.15 })));
console.log("G down 0.4, repaired latest:", JSON.stringify(moodBiasLine(down, { episode: ep("门禁"), threshold: 0.15, hits: H("门禁",3,0.5,true) })));

console.log("\n== item3b: isReusableAffectObject 退化对象 ==");
for (const s of ["算了","改吧","可以了","1ZH","他","她","等一下","好的","收到","这个报错堆栈","导出报错","regression","这件事"]) {
  console.log(JSON.stringify(s), "=>", isReusableAffectObject(s));
}
console.log("\n== EMA 时间常数 ==");
console.log("BASELINE_EMA_REF_HOURS =", BASELINE_EMA_REF_HOURS, " baselineEmaAlpha(1/6) =", baselineEmaAlpha(1/6));
for (const dt of [0.5, 1, 2, 6, 8.3, 12, 24]) console.log("dt=" + dt + "h alpha=" + baselineEmaAlpha(dt).toFixed(4) + " 剩余权重=" + (Math.pow(1-0.02, dt/ (1/6))).toFixed(4));
