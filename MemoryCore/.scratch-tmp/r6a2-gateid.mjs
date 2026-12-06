
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T=["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q=(s,...p)=>{try{return db.prepare(s).all(...p);}catch(e){return [{ERR:e.message}];}};
const gates=q("SELECT at,reason FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND entry_id LIKE 'mg-%' ORDER BY at",...T);
const out=[];
for (const g of gates) {
  const rows=q("SELECT action,layer,COUNT(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND ABS(strftime('%s',at)-strftime('%s',?))<=180 GROUP BY action,layer",...T,g.at);
  const pers=q("SELECT item_id,layer,updated_at,substr(text,1,60) t FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND ABS(strftime('%s',updated_at)-strftime('%s',?))<=180",...T,g.at);
  out.push({gate:g.at, reason:g.reason.slice(0,90), ledger:rows, personaTouched:pers});
}
console.log(JSON.stringify(out,null,1));
db.close();
