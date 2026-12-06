
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q=(s,...p)=>db.prepare(s).all(...p);
console.log("=== drift ledger: freeze vs degrade vs hold by layer (reason text) ===");
for (const r of q("SELECT layer, CASE WHEN reason LIKE '%→ freeze%' THEN 'freeze' WHEN reason LIKE '%→ degrade%' THEN 'degrade' WHEN reason LIKE '%hold%' THEN 'hold' ELSE 'other' END k, count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action='drift' GROUP BY layer, k ORDER BY layer",...T)) console.log(r.layer, r.k, r.c);
console.log("\n=== current frozen rows by layer ===");
for (const r of q("SELECT layer, count(*) c, group_concat(substr(item_id,1,30),' | ') ids FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND state='frozen' GROUP BY layer",...T)) console.log(r.layer, r.c, String(r.ids).slice(0,160));
console.log("\n=== trait drift rows ===");
for (const r of q("SELECT at, item_id, before_hash, after_hash, evidence_json FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id LIKE 'trait:%' ORDER BY at DESC LIMIT 8",...T)) console.log(r.at, r.item_id, String(r.before_hash).slice(0,8)+"->"+String(r.after_hash).slice(0,8), String(r.evidence_json).slice(0,80));
db.close();
