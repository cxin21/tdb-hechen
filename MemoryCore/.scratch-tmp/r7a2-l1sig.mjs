
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const q=(s,...p)=>db.prepare(s).all(...p);
console.log("count valence notnull:", JSON.stringify(q("SELECT COUNT(*) c, MIN(occurred_at) mn, MAX(occurred_at) mx FROM l1_records WHERE team_id=? AND user_id=? AND agent_id=? AND valence IS NOT NULL",T,U,A)));
console.log("dist:", JSON.stringify(q("SELECT ROUND(valence,2) v, COUNT(*) c FROM l1_records WHERE team_id=? AND user_id=? AND agent_id=? AND valence IS NOT NULL GROUP BY v ORDER BY c DESC LIMIT 20",T,U,A)));
console.log("last48h:", JSON.stringify(q("SELECT COUNT(*) c FROM l1_records WHERE team_id=? AND user_id=? AND agent_id=? AND valence IS NOT NULL AND occurred_at>=?",T,U,A,new Date(Date.now()-48*3600e3).toISOString())));
console.log("recent6:", JSON.stringify(q("SELECT occurred_at,valence,arousal,substr(content,1,40) x FROM l1_records WHERE team_id=? AND user_id=? AND agent_id=? AND valence IS NOT NULL ORDER BY occurred_at DESC LIMIT 6",T,U,A)));
