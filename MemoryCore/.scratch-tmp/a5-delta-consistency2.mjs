import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db", { readOnly: true });
const rows = db.prepare("select item_id, reason, before_json, evidence_json, gates_json from soul_ledger where action='drift' order by at asc, rowid asc").all();
console.log("sample_row_keys", JSON.stringify(rows[0]));
const mv = (s)=>{ const m = String(s).match(/state=(-?[0-9.]+)/); return m ? Number(m[1]) : null; };
let withState = 0, mismatch = [];
for (const r of rows) {
  const claimed = Number((String(r.reason).match(/Δ(-?[0-9.]+)/)||[])[1]);
  const b = mv(r.before_json);
  if (b != null) withState++;
}
console.log("rows", rows.length, "before_json_has_state", withState);
const reasons = rows.map(r=>String(r.reason));
console.log("distinct_axis_prefix", JSON.stringify([...new Set(reasons.map(s=>(s.match(/特质漂移 (\\w+)/)||[])[1]))]));
console.log("max_abs_delta_claimed", Math.max(...reasons.map(s=>Math.abs(Number((s.match(/Δ(-?[0-9.]+)/)||[])[1]||0)))).toFixed(4));
console.log("delta_gt_0.05", reasons.filter(s=>Math.abs(Number((s.match(/Δ(-?[0-9.]+)/)||[])[1]||0))>0.05+1e-9).length);
db.close();
