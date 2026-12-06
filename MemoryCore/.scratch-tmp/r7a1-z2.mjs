import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
// for zombie rows: latest ledger row before/after their valid_to
const z=db.prepare("SELECT item_id,layer,state,valid_to,weight,updated_at,last_evidence_at,meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND (state='active' OR state='degraded') AND valid_to IS NOT NULL AND trim(valid_to)<>''").all(...T);
console.log('ZCOUNT',z.length);
for(const r of z.slice(0,6)){
  const led=db.prepare("SELECT at,action,gates_json,substr(reason,1,50) r FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? ORDER BY at DESC LIMIT 4").all(...T,r.item_id);
  console.log('Z',r.layer,r.state,'w',r.weight,'vt',r.valid_to,'upd',r.updated_at,'lea',r.last_evidence_at);
  for(const l of led) console.log('   ',l.at,l.action,l.gates_json,'|',l.r);
}
db.close();
