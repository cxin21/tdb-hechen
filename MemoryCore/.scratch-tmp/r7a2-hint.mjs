
import { renderMoodLine, moodFocusOf, baselineToneOf, EMOTION_LABELS } from "./src/core/soul/emotion.js";
const mk = (label, valence, object, intensity) => ({ valence, arousal:0.5, baselineValence:0, baselineArousal:0.3, sampleCount:10, updatedAt:"2026-01-01T00:00:00.000Z", moodHalfLifeHours:48, emotion:{ object, label, intensity } });
const cases = [["恼火",-0.5,"门禁",0.8],["不安",-0.5,"门禁",0.8],["愧疚",-0.5,"门禁",0.8],["开心",0.5,"门禁",0.8],["平静",0,"门禁",0.8],["无奈",-0.3,"门禁",0.8]];
for (const [l,v,o,i] of cases) {
  const line = renderMoodLine(mk(l,v,o,i), { threshold: 0.075 });
  console.log("### "+l+" dv="+v+" -> "+JSON.stringify(line)+"  focus="+moodFocusOf(l));
}
console.log("--- no live emotion (object 退化) ---");
console.log(JSON.stringify(renderMoodLine(mk("恼火",-0.6,"算了",0.9),{threshold:0.075})));
console.log("--- EMOTION_LABELS count ---", EMOTION_LABELS.length, JSON.stringify(EMOTION_LABELS));
