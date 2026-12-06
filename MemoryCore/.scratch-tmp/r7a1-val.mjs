import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const id='values:d78f6c2d13faeb1c';
console.log('ROW',JSON.stringify(db.prepare("SELECT state,weight,valid_to,last_evidence_at,days_json,evidence_json,substr(text,1,80) t FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=?",...T,id).all()[0]));
for(const l of db.prepare("SELECT at,action,gates_json,substr(reason,1,80) r FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? ORDER BY at").all(...T,id)) console.log(l.at,l.action,l.gates_json,'|',l.r);
// all values rows state
console.log('VALUES',JSON.stringify(db.prepare("SELECT state,COUNT(*) n FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='values' GROUP BY state",...T).all()));
db.close();
