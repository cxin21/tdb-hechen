
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const q=(s,...a)=>db.prepare(s).all(...a);
console.log(JSON.stringify({
  ev: q("SELECT at,kind,label,delta_valence,note FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? AND at BETWEEN '2026-11-20T03:30' AND '2026-11-20T05:30' ORDER BY at",T,U,A),
},null,1));
db.close();
