
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const rows=db.prepare("SELECT team_id,user_id,agent_id,valence,arousal,observed_valence,observed_arousal,observed_at,updated_at,baseline_valence,sample_count FROM soul_state").all();
console.log("ROWS",rows.length);
for(const r of rows) console.log(JSON.stringify(r));
db.close();
