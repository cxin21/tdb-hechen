import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const q=(s,...a)=>db.prepare(s).all(...a);
const rows=q("SELECT team_id,user_id,agent_id,layer,state,weight,valid_to,item_id,meta_json,last_evidence_at FROM soul_persona WHERE (state='active' OR state='degraded') AND valid_to IS NOT NULL AND trim(valid_to)<>''");
const agg={};
for(const r of rows){ let m={}; try{m=JSON.parse(r.meta_json||'{}')}catch{}
  const ld=m.lastDrift?m.lastDrift.verdict:'none';
  const k=(m.supersededBy?'superseded':'NOT_superseded')+'|'+r.state+'|lastDrift='+ld;
  agg[k]=(agg[k]||0)+1; }
console.log('ZOMBIE_CLASS',JSON.stringify(agg,null,0));
const noSup=rows.filter(r=>{try{return !JSON.parse(r.meta_json||'{}').supersededBy}catch{return true}});
console.log('NOT_SUPERSEDED_ROWS',noSup.length);
for(const r of noSup) console.log('  ',r.team_id,r.layer,r.state,'w',r.weight,'vt',r.valid_to,'lea',r.last_evidence_at,r.item_id);
db.close();
