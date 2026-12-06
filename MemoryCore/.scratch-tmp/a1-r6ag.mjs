
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q=(s,...p)=>db.prepare(s).all(...p);
for (const itemId of ["identity:727c0939a975e9e5","identity:0aa0e0f81d7fcd1e","self:self:0f2aa1a25eb832b8"]) {
  console.log("=== "+itemId+" ===");
  for (const r of q("SELECT at, action, before_hash, after_hash, substr(reason,1,52) rsn FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? ORDER BY at DESC LIMIT 8",...T,itemId))
    console.log(" ", r.at, r.action, String(r.before_hash).slice(0,6)+"->"+String(r.after_hash).slice(0,6), "|", r.rsn);
}
console.log("\n=== stale freeze: lastDrift.verdict=freeze but current state not frozen ===");
const rows = q("SELECT layer,item_id,state,weight,meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?",...T);
const DECL = new Set(["boundary","values","narrative"]);
let byLayer={};
for (const r of rows) {
  let m={}; try{m=JSON.parse(r.meta_json||"{}");}catch{}
  const ld=m.lastDrift; if(!ld||ld.verdict!=="freeze") continue;
  const hasLedger = q("SELECT count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? AND at=? AND action='drift'",...T,r.item_id,ld.at)[0].c>0;
  const k = r.layer + (DECL.has(r.layer)?"(declared)":"") + " state="+r.state + " ledger@"+ (hasLedger?"sameAt":"noRowAt") ;
  byLayer[k]=(byLayer[k]||0)+1;
}
console.log(JSON.stringify(byLayer,null,1));
db.close();
