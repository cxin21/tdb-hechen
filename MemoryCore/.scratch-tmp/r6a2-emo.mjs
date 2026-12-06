
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T=["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q=(s,...p)=>{try{return db.prepare(s).all(...p);}catch(e){return [{ERR:e.message}];}};
const cur=q("SELECT emotion_object,emotion_label,emotion_intensity,emotion_at,valence,updated_at FROM soul_state WHERE team_id=? AND user_id=? AND agent_id=?",...T);
// snapshots may record emotion fields? check payload search for emotion_intensity
const snaps=q("SELECT ts,version,substr(payload_json,1,120) p FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC LIMIT 3",...T);
console.log(JSON.stringify({cur,snaps},null,1));
db.close();
