import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const rows=db.prepare("SELECT team_id,user_id,agent_id,layer,state,valid_to,weight,item_id,meta_json FROM soul_persona WHERE (state='active' OR state='degraded') AND valid_to IS NOT NULL AND trim(valid_to)<>''").all();
const g={};
for(const r of rows){ let m={}; try{m=JSON.parse(r.meta_json||'{}')}catch{}
  const k=r.layer+'|'+r.state+'|'+(m.supersededBy?'supBy':'noSupBy'); g[k]=(g[k]||0)+1; }
console.log('ZOMBIES_total',rows.length,JSON.stringify(g));
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const mine=rows.filter(r=>r.team_id===T[0]&&r.user_id===T[1]&&r.agent_id===T[2]);
console.log('MINE',mine.length,JSON.stringify(mine.map(r=>[r.layer,r.state,r.weight,r.valid_to,r.item_id,JSON.parse(r.meta_json||'{}').supersededBy?"sup":"nosup"])));
db.close();
