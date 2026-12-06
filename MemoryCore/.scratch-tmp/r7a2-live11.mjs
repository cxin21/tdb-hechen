
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T="team-2k12lgb650", U="usr-2m7b1144d9", A="agt-2m7buribzz";
const m=db.prepare("SELECT label,valence,arousal,intensity,half_life_hours,updated_at FROM soul_mood_state WHERE team_id=? AND user_id=? AND agent_id=?").all(T,U,A)[0];
const s=db.prepare("SELECT valence,baseline_valence,baseline_arousal,sample_count,emotion_label,emotion_object,emotion_intensity,updated_at FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?").all(T,U,A)[0];
console.log("mood_state:", JSON.stringify(m));
console.log("soul_state:", JSON.stringify(s));
console.log("dv =", (m.valence - s.baseline_valence).toFixed(4));
db.close();
