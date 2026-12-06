import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db", { readOnly: true });
const AXES=["warmth","agency","rigor","openness","stability","boundary"];
const q=(s,...p)=>{ try { return db.prepare(s).all(...p); } catch(e){ return [{ERR:String(e)}]; } };
const t=q("select axis_json, seed_state_json from soul_trait_state limit 1");
let axis=[], seed=[];
try{ axis=JSON.parse(t[0].axis_json); seed=JSON.parse(t[0].seed_state_json);}catch(e){}
console.log("axis", JSON.stringify(axis));
console.log("seed", JSON.stringify(seed));
const deltas = AXES.map((a,i)=>[a, Number(((axis?.[i]??0)-(seed?.[i]??0)).toFixed(4))]);
console.log("true_delta_by_index", JSON.stringify(deltas), "moved>0.05", deltas.filter(([,d])=>Math.abs(d)>0.05).length);
const snaps=q("select version, content_hash, payload_json, text from soul_snapshots order by version asc");
console.log("snapshots", snaps.length, "cols", snaps.length? Object.keys(snaps[0]).join(","):"-");
const traced=[];
for(const s of snaps){
  const blob=String(s.payload_json??"")+" "+String(s.text??"");
  const m=blob.match(/\[\s*-?0\.[0-9]+(?:\s*,\s*-?0\.[0-9]+){5}\s*\]/);
  traced.push([s.version, m?m[0]:null]);
}
console.log("snapshots_with_axis_vector", JSON.stringify(traced));
for(const a of AXES){
  const rows=q("select count(*) c from soul_persona_ledger where item_id=?", "trait:"+a);
  console.log("ledger_item_"+a, rows[0]?.c);
}
const anyW=q("select count(*) c from soul_persona_ledger where (after_json like '%warmth%' or before_json like '%warmth%' or reason like '%warmth%')");
const anyS=q("select count(*) c from soul_persona_ledger where (after_json like '%stability%' or before_json like '%stability%' or reason like '%stability%')");
console.log("ledger_mention_warmth", anyW[0]?.c, "stability", anyS[0]?.c);
const dr=q("select reason from soul_persona_ledger where action='drift' order by created_at asc");
const byAxis={};
for(const r of dr){ const m=String(r.reason).match(/特质漂移 (\\w+)/); const k=m?m[1]:"?"; byAxis[k]=(byAxis[k]??0)+1; }
console.log("drift_total", dr.length, "by_axis", JSON.stringify(byAxis));
console.log("drift_first3", JSON.stringify(dr.slice(0,3).map(r=>r.reason)));
console.log("drift_last3", JSON.stringify(dr.slice(-3).map(r=>r.reason)));
const g=q("select count(*) c from soul_persona_ledger where action='drift' and reason like '%归一%'");
console.log("drift_with_l1_note", g[0]?.c);
db.close();
