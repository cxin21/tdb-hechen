import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const q=(s,...a)=>db.prepare(s).all(...a);
console.log('LEDGER_MAX',JSON.stringify(q("SELECT MAX(at) m, COUNT(*) n FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=?",...T)));
console.log('PERSONA_MAXUPD',JSON.stringify(q("SELECT MAX(updated_at) m FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?",...T)));
console.log('SNAP_MAX',JSON.stringify(q("SELECT MAX(ts) m, COUNT(*) n FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=?",...T)));
console.log('LED_AFTER1436',JSON.stringify(q("SELECT at,action,layer,item_id,substr(reason,1,40) r FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND at>'2026-11-20T14:36:11' ORDER BY at",...T).slice(0,15)));
// human layer state vs valid_to
console.log('HUMAN',JSON.stringify(q("SELECT state, CASE WHEN valid_to IS NULL OR trim(valid_to)='' THEN 'noVT' ELSE 'VT' END v, COUNT(*) n FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='human' GROUP BY state,v",...T)));
db.close();
