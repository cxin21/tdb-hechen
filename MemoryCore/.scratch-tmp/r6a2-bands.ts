
import { renderMoodLine, readMood, baselineToneOf, isReusableAffectObject, moodBiasLine, decayMoodTowardBaseline, integrateMood } from "../src/core/soul/emotion.ts";

const base = { valence: 0.48, arousal: 0.44, baselineValence: 0.48, baselineArousal: 0.44, dominance: 0.5, baselineDominance: 0.49, sampleCount: 259, updatedAt: "2026-11-20T10:00:00.000Z", halfLifeHours: 48, label: "平静", intensity: 0 };
const out: any = { bands: [], determinism: null, bias: [], reusable: {} };
for (const dv of [0, 0.05, 0.12, 0.2, 0.3, 0.5, -0.05, -0.12, -0.2, -0.3, -0.5]) {
  const m = { ...base, valence: 0.48 + dv };
  const tone = baselineToneOf(m as any);
  const line = renderMoodLine(m as any);
  out.bands.push({ dv, toneText: tone.text, line });
}
// determinism: same input 5x
const m1 = { ...base, valence: 0.3579 };
const five = Array.from({ length: 5 }, () => renderMoodLine(m1 as any));
out.determinism = { unique: new Set(five).size, sample: five[0] };
// bias lines
for (const dv of [-0.4, -0.1, 0.1, 0.4]) {
  out.bias.push({ dv, line: moodBiasLine({ ...base, valence: 0.48 + dv } as any, { episode: { object: "交付延期", valence: 0.48 + dv } as any }) });
}
// reusable object judgments on real production strings
for (const s of ["AI在Q5中设计引导路径", "被当面指出不对", "/to-spec 请先规划整体设计方案", "交付延期", "已织入 1 条", "所有地方能用ideaMCP的先用这个"]) {
  out.reusable[s] = isReusableAffectObject(s);
}
// integrateMood: does baseline move with events? (attack4-adjacent)
const st = { ...base, sampleCount: 0, valence: 0.48, baselineValence: 0.48 };
const ev = (v: number, i: string) => ({ episodeId: "ep-"+i, at: "2026-11-20T09:00:00.000Z", object: "交付延期", valence: v, arousal: 0.6, intensity: 0.6, label: "不安" });
const r1 = integrateMood(st as any, [ev(-0.6,"1"),ev(-0.6,"2")] as any, new Date("2026-11-20T09:30:00.000Z") as any, {} as any);
const r2 = integrateMood({ ...st, valence: r1.valence, baselineValence: r1.baselineValence, baselineArousal: r1.baselineArousal, arousal: r1.arousal, sampleCount: r1.sampleCount, updatedAt: "2026-11-20T09:30:00.000Z" } as any, [ev(-0.6,"3"),ev(-0.6,"4")] as any, new Date("2026-11-20T10:00:00.000Z") as any, {} as any);
out.baselineDrag = { after2: { v: r1.valence, bv: r1.baselineValence, dev: r1.valence-r1.baselineValence }, after4: { v: r2.valence, bv: r2.baselineValence, dev: r2.valence-r2.baselineValence } };
console.log(JSON.stringify(out, null, 1));
