import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
// ledger rows with declared-hold gate
const hold=db.prepare("SELECT layer,action,COUNT(*) n,MIN(at) mn,MAX(at) mx FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND gates_json LIKE '%drift_hold_declared%' GROUP BY layer,action").all(...T);
console.log('HOLD_GATE',JSON.stringify(hold));
// drift ledger rows per layer with timestamps after 2026-11-20
const recent=db.prepare("SELECT layer,COUNT(*) n,MIN(at) mn,MAX(at) mx FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action='drift' AND at>='2026-11-19' GROUP BY layer").all(...T);
console.log('DRIFT_SINCE_1119',JSON.stringify(recent));
// persona rows: declared layers state x lastDrift verdict
const rows=db.prepare("SELECT layer,state,valid_to,weight,meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer IN ('values','boundary','narrative')").all(...T);
const agg={};
for(const r of rows){ let ld=null; try{ ld=JSON.parse(r.meta_json||'{}').lastDrift; }catch{}
  const k=r.layer+'|'+r.state+'|'+(ld?ld.verdict:'none')+'|'+(ld?(ld.method||''):''); agg[k]=(agg[k]||0)+1; }
console.log('DECL_STATE_LASTDRIFT',JSON.stringify(agg));
db.close();
