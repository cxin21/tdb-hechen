
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q=(s,...p)=>db.prepare(s).all(...p);
console.log("=== self:hx-47e2ffc59513 full timeline (at/action/gates/reason/before->after) ===");
for (const r of q("SELECT at,action,gates_json,before_hash,after_hash,reason FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? ORDER BY at",...T,"self:hx-47e2ffc59513"))
  console.log(r.at, r.action, "gates="+r.gates_json, String(r.before_hash).slice(0,6)+"->"+String(r.after_hash).slice(0,6), "|", r.reason);
db.close();
