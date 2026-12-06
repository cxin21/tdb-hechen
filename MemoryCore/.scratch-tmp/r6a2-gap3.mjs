
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const one=(s,...p)=>db.prepare(s).get(...p);
const cols=(t)=>db.prepare("PRAGMA table_info("+t+")").all().map(c=>c.name);
const epCols=cols("soul_episodes");
const ep=one("SELECT count(*) c FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=?",T,U,A);
const ev=one("SELECT count(*) c FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=?",T,U,A);
const st=one("SELECT sample_count,valence,arousal,baseline_valence,updated_at FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?",T,U,A);
const kinds=db.prepare("SELECT kind,count(*) c FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY kind ORDER BY c DESC").all(T,U,A);
const kindInEvents=db.prepare("SELECT kind,count(*) c FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY kind").all(T,U,A);
console.log(JSON.stringify({epCols,episodes:ep.c,events:ev.c,sample_count:st.sample_count,state:st,kinds,kindInEvents},null,1));
db.close();
