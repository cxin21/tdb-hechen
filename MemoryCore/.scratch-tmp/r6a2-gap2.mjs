
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const one=(s)=>db.prepare(s).get(T,U,A);
const st=one("SELECT valence,arousal,baseline_valence,baseline_arousal,sample_count,updated_at,emotion_label,emotion_intensity,emotion_at FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?");
const ms=one("SELECT label,valence,arousal,intensity,updated_at,decay_pending_valence,decay_pending_since FROM soul_mood_state WHERE team_id=? AND user_id=? AND agent_id=?");
const ep=one("SELECT count(*) c, max(created_at) mx FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=?");
const ev=one("SELECT count(*) c, max(at) mx FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=?");
const last5=db.prepare("SELECT at,kind,delta_valence,delta_arousal,note FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY at DESC LIMIT 5").all(T,U,A);
console.log(JSON.stringify({state:st,mood:ms,episodes:ep,events:ev,last5},null,1));
db.close();
