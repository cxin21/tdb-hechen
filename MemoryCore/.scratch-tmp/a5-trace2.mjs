import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db", { readOnly: true });
const AXES=["warmth","agency","rigor","openness","stability","boundary"];
console.log("soul_ledger COLS", db.prepare("pragma table_info(soul_ledger)").all().map(c=>c.name).join(","));
const q=(s,...p)=>{ try { return db.prepare(s).all(...p); } catch(e){ return [{ERR:String(e)}]; } };
for(const a of AXES){
  console.log("item_"+a, q("select count(*) c from soul_ledger where item_id=?", "trait:"+a)[0]?.c);
}
console.log("mention_warmth", q("select count(*) c from soul_ledger where (after_json like '%warmth%' or before_json like '%warmth%' or reason like '%warmth%')")[0]?.c);
console.log("mention_stability", q("select count(*) c from soul_ledger where (after_json like '%stability%' or before_json like '%stability%' or reason like '%stability%')")[0]?.c);
const dr=q("select reason from soul_ledger where action='drift' order by ts asc, rowid asc");
const byAxis={};
for(const r of dr){ const m=String(r.reason).match(/特质漂移 (\\w+)/); const k=m?m[1]:"?"; byAxis[k]=(byAxis[k]??0)+1; }
console.log("drift_total", dr.length, JSON.stringify(byAxis));
console.log("drift_first4", JSON.stringify(dr.slice(0,4).map(r=>r.reason)));
console.log("l1_notes", q("select count(*) c from soul_ledger where action='drift' and reason like '%归一%'")[0]?.c);
console.log("drift_time_range", JSON.stringify(q("select min(ts) a, max(ts) b from soul_ledger where action='drift'")[0]));
console.log("snap_payload_sample", JSON.stringify(q("select version, substr(payload_json,1,220) p from soul_snapshots order by version limit 2")));
db.close();
