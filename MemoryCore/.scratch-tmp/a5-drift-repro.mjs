import { driftTraits } from "../src/core/soul/trait-drift.js";
const AXES=["warmth","agency","rigor","openness","stability","boundary"];
// 场景：存量 state 已接近预算上限，只有 agency 拿到票
const state = { warmth: 0.30, agency: 0.05, rigor: 0.05, openness: 0.05, stability: 0.04, boundary: 0 };
const votes = [{ episodeId: "ep-1", axis: "agency", delta: 1 }];
const r = driftTraits(state, votes, {});
console.log("l1Clamped", r.l1Clamped, "changed", r.changed);
for (const a of AXES) {
  const before = state[a], after = r.state[a];
  const ax = r.axes.find(x => x.axis === a);
  console.log(a, "before", before.toFixed(4), "after", after.toFixed(4), "actualΔ", (after-before).toFixed(4), "ledgerΔ(field)", ax?.delta, "reason", ax?.reason ?? "-", "=> row?", (ax && ax.delta !== 0) ? "YES" : "NO");
}
