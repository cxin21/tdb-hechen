
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
const q=(s,...a)=>db.prepare(s).all(...a);
const st=q("SELECT emotion_object, emotion_label, emotion_intensity, emotion_at, cause_event_ids FROM (SELECT emotion_object,emotion_label,emotion_intensity,emotion_at,'' AS cause_event_ids FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?)",T,U,A);
const mood=q("SELECT label, cause_event_ids_json, intensity, updated_at FROM soul_mood_state WHERE team_id=? AND user_id=? AND agent_id=?",T,U,A);
const emo=q("SELECT DISTINCT object FROM soul_emotions WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY at DESC LIMIT 25",T,U,A);
const ledgerCols=q("PRAGMA table_info(soul_ledger)").map(c=>c.name);
console.log(JSON.stringify({st,mood,emo,ledgerCols},null,1));
db.close();
