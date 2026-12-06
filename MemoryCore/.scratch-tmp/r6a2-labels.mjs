
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const q=(s,...a)=>db.prepare(s).all(...a);
console.log(JSON.stringify({
  labels: q("SELECT label, COUNT(*) n, ROUND(AVG(valence),3) av, ROUND(AVG(intensity),3) ai FROM soul_emotions WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY label ORDER BY n DESC",T,U,A),
  objs: q("SELECT object, COUNT(*) n FROM soul_emotions WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY object ORDER BY n DESC LIMIT 12",T,U,A),
  apprLabels: q("SELECT label, COUNT(*) n, ROUND(SUM(delta_valence),3) sv FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? AND kind='appraisal' GROUP BY label ORDER BY n DESC",T,U,A),
},null,1));
db.close();
