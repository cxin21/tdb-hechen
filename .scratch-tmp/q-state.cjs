
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const t = ['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const s = db.prepare('SELECT valence,arousal,baseline_valence,baseline_arousal,sample_count,emotion_label,emotion_intensity,updated_at,observed_valence,observed_arousal,observed_at FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?').get(...t);
const m = db.prepare('SELECT label,valence,arousal,intensity,half_life_hours,updated_at FROM soul_mood_state WHERE team_id=? AND user_id=? AND agent_id=?').get(...t);
console.log(JSON.stringify({state:s, mood:m}, null, 1));
db.close();
