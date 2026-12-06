import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const q=(s,...a)=>db.prepare(s).all(...a);
console.log('TOTAL',JSON.stringify(q("SELECT COUNT(*) n FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?",...T)));
console.log('BYLAYER',JSON.stringify(q("SELECT layer,state,COUNT(*) n FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY layer,state",...T)));
console.log('VAL_ROWS',JSON.stringify(q("SELECT item_id,state,valid_to FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='values'",...T).slice(0,25)));
console.log('LED_MAX',JSON.stringify(q("SELECT MAX(at) m,COUNT(*) n FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=?",...T)));
db.close();
