
import { reconcileMoodLabel, moodLabelForDeviation } from "../../src/core/soul/turn-state-assembler.ts";
import { renderPersonaCardV13 } from "../../src/core/soul/card-v13.ts";
const labels = ["平静","意外","悬着","无奈","释然","欣慰","烦躁","失落","同情","尴尬","害羞","委屈","愧疚","笃定","不安"];
console.log("label | dv=+0.03 turn-label | card-line");
for (const stored of labels) {
  const turn = reconcileMoodLabel(stored, 0.03);
  const card = renderPersonaCardV13({
    version: "v13",
    now: "2026-11-20T15:00:00.000Z",
    mood: { valence: 0.53, arousal: 0.4, baselineValence: 0.5, baselineArousal: 0.4 },
    structured: { mood: { label: stored, valence: 0.53, arousal: 0.4, intensity: 0.4, updatedAt: "2026-11-20T14:59:00.000Z" } },
  });
  const m = String(card.text).match(/心里那点[^。]*。/u);
  console.log(stored + " | " + turn + " | " + (m ? m[0] : "(none)"));
}
console.log("--- dv=-0.19 ---");
for (const stored of ["意外","悬着","无奈"]) {
  const turn = reconcileMoodLabel(stored, -0.19);
  const card = renderPersonaCardV13({
    version: "v13",
    now: "2026-11-20T15:00:00.000Z",
    mood: { valence: 0.31, arousal: 0.4, baselineValence: 0.5, baselineArousal: 0.4 },
    structured: { mood: { label: stored, valence: 0.31, arousal: 0.4, intensity: 0.4, updatedAt: "2026-11-20T14:59:00.000Z" } },
  });
  const m = String(card.text).match(/心里那点[^。]*。/u);
  console.log(stored + " | " + turn + " | " + (m ? m[0] : "(none)"));
}
