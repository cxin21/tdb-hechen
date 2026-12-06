import { SEED_LABELS, normalizeDirection, cosine } from "../src/core/soul/traits.js";
const seeds = SEED_LABELS.map((s) => ({ label: s.label, d: normalizeDirection(s.direction) }));
const cands = {
  "先回话后核对": { warmth: 0.3, agency: -0.25, rigor: -0.7, openness: 0.2, stability: 0.1, boundary: 0.45 },
  "对账到对上": { warmth: 0.0, agency: 0.3, rigor: 0.9, openness: -0.45, stability: 0.2, boundary: 0.2 },
  "不替人猜": { warmth: -0.45, agency: 0.35, rigor: 0.1, openness: -0.5, stability: 0.15, boundary: 0.7 },
  "短句直给": { warmth: -0.5, agency: 0.4, rigor: 0.15, openness: -0.55, stability: 0.3, boundary: 0.55 },
  "先认再补": { warmth: 0.35, agency: -0.1, rigor: 0.5, openness: 0.4, stability: 0.6, boundary: 0.5 },
  "漏了就报": { warmth: 0.1, agency: 0.05, rigor: 0.55, openness: 0.0, stability: 0.25, boundary: 0.85 },
};
for (const [name, raw] of Object.entries(cands)) {
  const d = normalizeDirection(raw);
  let best = { label: "", sim: -2 };
  for (const s of seeds) { const sim = cosine(d, s.d); if (sim > best.sim) best = { label: s.label, sim }; }
  console.log(name, "maxCos=" + best.sim.toFixed(3), "vs " + best.label);
}
