
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const q=(s,...a)=>db.prepare(s).all(...a);
console.log(JSON.stringify({
 reg: q("SELECT kind, COUNT(*) n, SUM(delta_valence) sv, SUM(delta_arousal) sa, MIN(delta_valence) mn, MAX(delta_valence) mx FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY kind",T,U,A),
 regByDay: q("SELECT substr(at,1,10) d, COUNT(*) n, ROUND(SUM(delta_valence),4) sv FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? AND kind='regulation' GROUP BY d ORDER BY d",T,U,A),
 apprByDay: q("SELECT substr(at,1,10) d, COUNT(*) n FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? AND kind='appraisal' GROUP BY d ORDER BY d",T,U,A),
}, null, 1));
db.close();
