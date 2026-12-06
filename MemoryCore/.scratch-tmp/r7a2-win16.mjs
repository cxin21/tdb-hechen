
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const rows = db.prepare("SELECT at,kind,label,delta_valence,note FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? AND at BETWEEN ? AND ? ORDER BY at").all(T,U,A,"2026-11-13T00:00:00.000Z","2026-11-17T00:00:00.000Z");
for (const r of rows) console.log(r.at, "|", r.kind, "|", r.label, "| dv=", r.delta_valence, "|", r.note);
const m = db.prepare("SELECT label,valence,arousal,intensity,half_life_hours,updated_at FROM soul_mood_state WHERE team_id=? AND user_id=? AND agent_id=?").get(T,U,A);
const s = db.prepare("SELECT valence,baseline_valence,emotion_label,emotion_intensity,emotion_object,sample_count,updated_at FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?").get(T,U,A);
console.log("MOODSTATE", JSON.stringify(m));
console.log("SOULSTATE", JSON.stringify(s));
