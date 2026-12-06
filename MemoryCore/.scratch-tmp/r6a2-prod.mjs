import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q = (sql, ...a) => db.prepare(sql).all(...a);
console.log("episodes 04:30-06:10:", JSON.stringify(q("SELECT at,kind,valence,arousal,intensity,object,affect_source,mood_integrated_at FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=? AND at BETWEEN ? AND ? ORDER BY at", ...T, "2026-11-20T04:30:00Z", "2026-11-20T06:10:00Z")));
console.log("moodEvents 04:30-06:10:", JSON.stringify(q("SELECT at,kind,label,delta_valence,delta_arousal,note FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? AND at BETWEEN ? AND ? ORDER BY at", ...T, "2026-11-20T04:30:00Z", "2026-11-20T06:10:00Z")));
console.log("emotions 04:30-06:10:", JSON.stringify(q("SELECT at,label,valence,arousal,intensity,object FROM soul_emotions WHERE team_id=? AND user_id=? AND agent_id=? AND at BETWEEN ? AND ? ORDER BY at", ...T, "2026-11-20T04:30:00Z", "2026-11-20T06:10:00Z")));
db.close();
