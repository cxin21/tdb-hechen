
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const q=(s,...p)=>db.prepare(s).all(...p);
console.log("by type:", JSON.stringify(q("SELECT type, COUNT(*) n, ROUND(AVG(valence),3) mean, SUM(CASE WHEN valence=0.5 THEN 1 ELSE 0 END) at05, SUM(CASE WHEN arousal=0 THEN 1 ELSE 0 END) ar0 FROM l1_records WHERE team_id=? AND user_id=? AND agent_id=? AND valence IS NOT NULL GROUP BY type ORDER BY n DESC",T,U,A)));
console.log("0.5&arousal0:", JSON.stringify(q("SELECT COUNT(*) n FROM l1_records WHERE team_id=? AND user_id=? AND agent_id=? AND valence=0.5 AND arousal=0",T,U,A)));
console.log("total l1:", JSON.stringify(q("SELECT COUNT(*) n FROM l1_records WHERE team_id=? AND user_id=? AND agent_id=?",T,U,A)));
console.log("by month:", JSON.stringify(q("SELECT substr(occurred_at,1,7) m, COUNT(*) n, ROUND(AVG(valence),3) mean FROM l1_records WHERE team_id=? AND user_id=? AND agent_id=? AND valence IS NOT NULL GROUP BY m ORDER BY m",T,U,A)));
