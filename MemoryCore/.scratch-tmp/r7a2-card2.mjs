
import { renderPersonaCardV13 } from "../src/core/soul/card-v13.ts";
import { reconcileMoodLabel } from "../src/core/soul/turn-state-assembler.ts";
const profile = { name: "小助手" };
const cases = [
  { stored: "意外", v: 0.31, bv: 0.50 },
  { stored: "悬着", v: 0.31, bv: 0.50 },
  { stored: "悬着", v: 0.62, bv: 0.50 },
  { stored: "平静", v: 0.44, bv: 0.48 },
  { stored: "平静", v: 0.31, bv: 0.50 },
];
for (const c of cases) {
  let snap;
  try {
    snap = renderPersonaCardV13({
      now: "2026-11-20T15:00:00.000Z",
      profile,
      mood: { valence: c.v, arousal: 0.4, baselineValence: c.bv, baselineArousal: 0.44 },
      structured: { mood: { label: c.stored, valence: c.v, arousal: 0.4, intensity: 0.4, updatedAt: "2026-11-20T14:59:00.000Z" } },
    });
  } catch (err) {
    console.log(JSON.stringify({ stored: c.stored, error: String(err).slice(0, 120) }));
    continue;
  }
  const lines = String(snap.text).split("\n").filter((l) => /比基线|心里那点/.test(l));
  console.log(JSON.stringify({ stored: c.stored, dv: +(c.v - c.bv).toFixed(3), tailLabel: reconcileMoodLabel(c.stored, c.v - c.bv), cardLines: lines }));
}
