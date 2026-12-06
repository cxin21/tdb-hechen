import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db", { readOnly: true });
const rows = db.prepare("select item_id, reason, before_json, after_json, gates_json from soul_ledger where action='drift' order by at asc, rowid asc").all();
let mismatch = [], ok = [];
for (const r of rows) {
  const md = String(r.reason).match(/Δ(-?[0-9.]+)/);
  const bj = String(r.before_json||""), aj = String(r.after_json||"");
  const mv = (s)=>{ const m = s.match(/state=(-?[0-9.]+)/); return m ? Number(m[1]) : null; };
  const b = mv(bj), a = mv(aj);
  const realDelta = (b!=null && a!=null) ? Number((a-b).toFixed(4)) : null;
  const claimed = md ? Number(md[1]) : null;
  const rec = { item: r.item_id, claimed, realDelta, before: b, after: a };
  if (claimed != null && realDelta != null && Math.abs(claimed - realDelta) > 1e-6) mismatch.push(rec); else ok.push(rec);
}
console.log("drift_rows", rows.length, "claimed_eq_real", ok.length, "mismatch", mismatch.length);
console.log("mismatch_samples", JSON.stringify(mismatch.slice(0,6)));
console.log("ok_samples", JSON.stringify(ok.slice(0,3)));
console.log("max_abs_claimed", Math.max(...rows.map(r=>Math.abs(Number((String(r.reason).match(/Δ(-?[0-9.]+)/)||[])[1]||0)))).toFixed(4));
db.close();
