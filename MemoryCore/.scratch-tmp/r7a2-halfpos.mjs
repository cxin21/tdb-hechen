
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const q=(s,...p)=>db.prepare(s).all(...p);
console.log("== 20 sample rows valence=0.5 ==");
for(const r of q("SELECT occurred_at,type,arousal,significance,substr(content,1,70) x FROM l1_records WHERE team_id=? AND user_id=? AND agent_id=? AND valence=0.5 ORDER BY occurred_at DESC LIMIT 20",T,U,A))
  console.log(r.occurred_at.slice(0,16), r.type, "a="+r.arousal, "s="+r.significance, "|", r.x.replace(/\s+/g," "));
console.log("== count exactly 0.5 / 0.4 / 0.3 all tenants ==");
console.log(JSON.stringify(q("SELECT valence v, COUNT(*) c FROM l1_records WHERE valence IS NOT NULL GROUP BY v ORDER BY c DESC LIMIT 8")));
console.log("arousal dist top:", JSON.stringify(q("SELECT arousal a, COUNT(*) c FROM l1_records WHERE valence IS NOT NULL GROUP BY a ORDER BY c DESC LIMIT 8")));
