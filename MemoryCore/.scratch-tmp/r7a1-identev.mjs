import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const rows=db.prepare("SELECT item_id,evidence_json,days_json,last_evidence_at FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='identity'").all(...T);
const per={}; for(const r of rows){let ev=[];try{ev=JSON.parse(r.evidence_json||'[]')}catch{} per[r.item_id]=ev;}
const freq={}; for(const ev of Object.values(per)) for(const e of ev) freq[e]=(freq[e]||0)+1;
const shared=Object.entries(freq).filter(([,c])=>c>=10).sort((a,b)=>b[1]-a[1]);
console.log('IDENT_ROWS',rows.length,'DISTINCT_EV',Object.keys(freq).length);
console.log('EV_SHARED_BY_>=10_ROWS',shared.length);
console.log('TOP_SHARED',JSON.stringify(shared.slice(0,12)));
// episodes tagged identity in last 3 days
const eps=db.prepare("SELECT episode_id,substr(at,1,19) at,layers_json,substr(title,1,40) t FROM soul_episodes WHERE team_id=? AND user_id=? AND agent_id=? AND at>='2026-11-19' ORDER BY at DESC").all(...T);
const idEps=eps.filter(e=>{try{return (JSON.parse(e.layers_json||'[]')).includes('identity')}catch{return false}});
console.log('IDENTITY_EPS_SINCE_11_19',idEps.length);
for(const e of idEps.slice(0,6)) console.log('  ep',e.episode_id,e.at,'|',e.t,'| rowsBacked',freq[e.episode_id]||0);
db.close();
