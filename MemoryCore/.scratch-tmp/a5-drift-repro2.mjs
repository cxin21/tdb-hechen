import { driftTraits } from "../src/core/soul/trait-drift.js";
const AXES=["warmth","agency","rigor","openness","stability","boundary"];
const state = { warmth: 0.30, agency: 0.10, rigor: 0.05, openness: 0.05, stability: 0.04, boundary: 0 };
const sum = AXES.reduce((s,a)=>s+Math.abs(state[a]),0);
// 3 票同轴 → net=3 → tanh(1)=0.7616*alpha
const votes = [1,2,3].map(i=>({ episodeId: "ep-"+i, axis: "agency", delta: 1 }));
const r = driftTraits(state, votes, {});
console.log("input_sum", sum.toFixed(4), "l1Clamped", r.l1Clamped, "changed", r.changed);
let movedButNoRow = [], rowsFor=[];
for (const a of AXES) {
  const before = state[a], after = r.state[a];
  const ax = r.axes.find(x => x.axis === a);
  const row = ax && ax.delta !== 0;
  if (row) rowsFor.push(a);
  if (Math.abs(after-before) > 1e-9 && !row) movedButNoRow.push([a, Number((after-before).toFixed(4))]);
  console.log(a, "before", before.toFixed(4), "after", after.toFixed(4), "actualΔ", (after-before).toFixed(4), "ledger_row_delta", ax?.delta, "reason", ax?.reason ?? "-", row ? "ROW" : "NO_ROW");
}
console.log("ledger_rows_for_axes", JSON.stringify(rowsFor));
console.log("moved_without_ledger_row", JSON.stringify(movedButNoRow));
console.log("final_sum", AXES.reduce((s,a)=>s+Math.abs(r.state[a]),0).toFixed(4));
