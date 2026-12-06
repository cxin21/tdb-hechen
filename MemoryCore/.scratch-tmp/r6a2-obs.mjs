
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q=(s,...p)=>{try{return db.prepare(s).all(...p);}catch(e){return [{ERR:e.message}];}};
const cols=q("PRAGMA table_info(soul_state)").map(c=>c.name);
const n=q("SELECT COUNT(*) c FROM soul_state")[0];
const eq=q("SELECT COUNT(*) c FROM soul_state WHERE observed_valence IS NOT NULL AND observed_arousal IS NOT NULL AND observed_valence = observed_arousal")[0];
const tot2=q("SELECT COUNT(*) c FROM soul_state WHERE observed_valence IS NOT NULL")[0];
const sample=q("SELECT team_id,user_id,agent_id,valence,arousal,observed_valence,observed_arousal,observed_at FROM soul_state WHERE observed_valence IS NOT NULL ORDER BY observed_at DESC LIMIT 8");
console.log(JSON.stringify({cols,rows:n,eqObserved:eq,withObserved:tot2,sample},null,1));
db.close();
