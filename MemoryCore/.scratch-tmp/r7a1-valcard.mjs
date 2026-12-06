import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const snap=db.prepare("SELECT ts,version,payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC LIMIT 1").get(...T);
const pl=JSON.parse(snap.payload_json);
console.log('WARNINGS',JSON.stringify(pl.warnings));
const vals=db.prepare("SELECT item_id,state,valid_to,weight,meta_json,substr(text,1,24) t FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='values'").all(...T);
let sup=0,nosup=0;
for(const v of vals){ let m={}; try{m=JSON.parse(v.meta_json||'{}')}catch{}
  if(typeof m.supersededBy==='string') sup++; else nosup++;
  console.log('  V',v.state,'vt',!!v.valid_to,'sup',m.supersededBy??'-','w',v.weight,'|',v.t,'| inText=',pl.text.includes(v.t.slice(0,10)));
}
console.log('VALUES sup',sup,'nosup',nosup);
console.log('HAS_ningke', pl.text.includes('宁可'));
db.close();
