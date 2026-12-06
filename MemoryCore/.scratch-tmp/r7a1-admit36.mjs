import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const ids=['relationship:hx-a5f33238e868','relationship:hx-fb6f321309fa'];
// take all 13 admits at the tick
const tick=db.prepare("SELECT item_id,action,layer,at,evidence_json,gates_json FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND at LIKE '2026-11-20T14:36:10.897%' AND action='admit'").all(...T);
console.log('TICK_ADMITS',tick.length);
for(const t of tick){
  const hist=db.prepare("SELECT COUNT(*) c, MIN(at) f, MAX(at) l FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? AND action='admit'").get(...T,t.item_id);
  const prior=db.prepare("SELECT created_at,state,weight,days_json,substr(evidence_json,1,120) ev FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=?").get(...T,t.item_id);
  console.log(' A',t.item_id,'admitN',hist.c,'first',hist.f?.slice(0,19),'created',prior?.created_at?.slice(0,19),'state',prior?.state,'w',prior?.weight,'days',prior?.days_json);
}
// per-layer object emptiness
const rows=db.prepare("SELECT layer,state,meta_json,valid_to,item_id FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?").all(...T);
const agg={};
for(const r of rows){let m={};try{m=JSON.parse(r.meta_json||'{}')}catch{}
 const k=r.layer+'|'+r.state; const o=(agg[k]||={n:0,obj:0,vt:0,sup:0});
 o.n++; if(typeof m.object==='string'&&m.object.trim())o.obj++; if(r.valid_to)o.vt++; if(typeof m.supersededBy==='string')o.sup++; }
for(const k of Object.keys(agg).sort()) console.log(' LAYER',k,JSON.stringify(agg[k]));
// identity rows: last_evidence_at distribution
const idr=db.prepare("SELECT substr(last_evidence_at,1,19) lea, COUNT(*) c FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='identity' GROUP BY lea ORDER BY c DESC").all(...T);
console.log('IDENTITY_LEA',JSON.stringify(idr));
db.close();
