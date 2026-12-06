
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q=(s,...p)=>db.prepare(s).all(...p);
for (const r of q("SELECT layer,item_id,state,weight,evidence_json,meta_json,source_event_ids_json,valid_from,valid_to,last_evidence_at FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=?",...T,"self:hx-47e2ffc59513")) {
  const m=JSON.parse(r.meta_json||"{}");
  console.log("state="+r.state,"w="+r.weight,"valid_from="+r.valid_from,"valid_to="+r.valid_to,"lastEv="+r.last_evidence_at);
  console.log("evidence_json:", r.evidence_json);
  console.log("source_event_ids:", r.source_event_ids_json);
  console.log("meta keys:", Object.keys(m), "source="+m.source, "days="+JSON.stringify(m.evidenceDays), "object="+m.object);
}
db.close();
