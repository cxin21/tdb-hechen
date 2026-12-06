import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const rows=db.prepare("SELECT item_id,state,weight,last_evidence_at,created_at,days_json,evidence_json,substr(text,1,50) t FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='identity'").all(...T);
const evc=new Map();
for(const r of rows){let ev=[];try{ev=JSON.parse(r.evidence_json||'[]')}catch{}
  console.log('I',r.item_id,'lea',r.last_evidence_at?.slice(0,19),'created',r.created_at?.slice(0,19),'days',r.days_json,'evN',ev.length,'|',r.t);
  evc.set(r.item_id,ev);
}
const all=new Set(); for(const v of evc.values()) v.forEach(x=>all.add(x));
console.log('DISTINCT_EV_ACROSS_21',all.size);
console.log('IDENTICAL_EV_SETS', new Set([...evc.values()].map(v=>v.slice().sort().join(','))).size);
db.close();
