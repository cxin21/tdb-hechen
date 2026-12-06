import { renderPersonaCardV13 } from "../src/core/soul/card-v13.ts";
import { reconcileMoodLabel } from "../src/core/soul/turn-state-assembler.ts";
const base = {
  profile: { name: "何晨", role: "", org: "", language: "zh" },
  declared: [], observed: [], relations: [], values: [], goals: [], boundaries: [],
  narrative: [], selfModel: null, calibration: null, workingState: null,
  now: { at: "2026-11-20T15:09:00.000Z" },
};
function run(label, valence, baselineValence, intensity) {
  const mood = { valence, baselineValence, baselineArousal: 0.45, arousal: 0.42, intensity, emotionLabel: label, emotionObject: "AI 取证发现", emotionIntensity: intensity, emotionAt: "2026-11-20T14:51:47.322Z", emotionWrittenAt: "2026-11-20T14:51:47.322Z" };
  const out = renderPersonaCardV13({ ...base, mood });
  const txt = JSON.stringify(out);
  const lines = (txt.match(/比基线[^"]*。|心里那点[^"]*。/g) || []);
  const dv = valence - baselineValence;
  console.log("stored=" + label + " dv=" + dv.toFixed(3) + " | tailLabel=" + reconcileMoodLabel(label, dv) + " | card=" + JSON.stringify(lines));
}
run("不安", 0.42, 0.46, 0.25);
run("不安", 0.42, 0.46, 0.0);
run("意外", 0.42, 0.46, 0.30);
run("平静", -0.22, -0.18, 0.20);
