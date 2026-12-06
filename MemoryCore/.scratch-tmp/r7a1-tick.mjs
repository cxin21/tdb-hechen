import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const tick=db.prepare("SELECT layer,action,item_id,substr(reason,1,40) r FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND at='2026-11-20T14:36:10.897Z'").all(...T);
const adm=new Set(tick.filter(t=>t.action==='admit').map(t=>t.item_id));
const frz=new Set(tick.filter(t=>t.action==='freeze').map(t=>t.item_id));
console.log('TICK_count',tick.length,'admit',adm.size,'freeze',frz.size,'invalidate',tick.filter(t=>t.action==='invalidate').length);
const inter=[...adm].filter(x=>frz.has(x));
console.log('ADMIT_INTERSECT_FREEZE',JSON.stringify(inter));
console.log('SAMPLE_ADMIT',JSON.stringify([...adm].slice(0,6)));
console.log('SAMPLE_FREEZE',JSON.stringify([...frz].slice(0,6)));
// values active with lastDrift freeze
const rows=db.prepare("SELECT item_id,layer,state,valid_to,weight,meta_json,last_evidence_at FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='values' AND state='active'").all(...T);
for(const r of rows){ let m={}; try{m=JSON.parse(r.meta_json||'{}')}catch{}
  console.log('VAL_ACTIVE',r.item_id,'vt',r.valid_to,'w',r.weight,'lastDrift',JSON.stringify(m.lastDrift),'supBy',m.supersededBy);
  const hist=db.prepare("SELECT at,action,gates_json,substr(reason,1,70) r FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? ORDER BY at DESC LIMIT 8").all(...T,r.item_id);
  for(const h of hist) console.log('   LED',h.at,h.action,h.gates_json,h.r);
}
db.close();
