
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q=(s,...p)=>db.prepare(s).all(...p);
for (const r of q("SELECT at,action,before_json,evidence_json FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? AND action='update' ORDER BY at LIMIT 4",...T,"self:hx-47e2ffc59513")) {
  const b = JSON.parse(r.before_json||"{}");
  console.log(r.at, "before: state="+b.state, "w="+b.weight, "days="+JSON.stringify(b.evidenceDays), "evIds="+JSON.stringify(b.evidenceIds), "driftHistory="+JSON.stringify(b.driftHistory));
  console.log("   nowEvidence:", (JSON.parse(r.evidence_json||"[]")).slice(0,4));
}
db.close();
