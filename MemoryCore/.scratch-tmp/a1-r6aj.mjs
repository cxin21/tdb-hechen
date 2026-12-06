
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q=(s,...p)=>db.prepare(s).all(...p);
console.log("=== persona rows updated_at after 2026-11-19T21:32 ===");
for (const r of q("SELECT layer,item_id,state,weight,updated_at,meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND updated_at>=? ORDER BY updated_at",...T,"2026-11-19T21:32:00")) {
  let m={}; try{m=JSON.parse(r.meta_json||"{}");}catch{}
  console.log(r.updated_at, r.layer, r.item_id, "state="+r.state, "w="+r.weight, "lastDrift="+JSON.stringify(m.lastDrift));
}
console.log("\n=== count persona updated_at by day ===");
console.log(JSON.stringify(q("SELECT substr(updated_at,1,10) d, count(*) c FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY d ORDER BY d DESC LIMIT 6",...T)));
console.log("\n=== ledger drift rows with trait: items today ===");
for (const r of q("SELECT at,layer,item_id,action,substr(reason,1,60) rsn FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id LIKE 'trait:%' AND action='drift' ORDER BY at DESC LIMIT 5",...T)) console.log(r.at,r.layer,r.item_id,r.action,"|",r.rsn);
db.close();
