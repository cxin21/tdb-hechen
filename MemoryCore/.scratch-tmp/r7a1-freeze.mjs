import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const rows=db.prepare("SELECT item_id, at, layer, action, before_json, reason FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY at").all(...T);
const byItem=new Map();
for(const r of rows){ let b=null; try{b=JSON.parse(r.before_json||'null')}catch{}
  const a=byItem.get(r.item_id)||[]; a.push({at:r.at,layer:r.layer,action:r.action,state:b&&b.state,weight:b&&b.weight,reason:r.reason}); byItem.set(r.item_id,a); }
// 1) drift entries claiming freeze: what state did the item actually go to?
const claim={}; const samples=[];
for(const [id,list] of byItem){
  for(let i=0;i<list.length;i++){
    const e=list[i]; if(e.action!=='drift') continue;
    const m=/→\s*(freeze|degrade|ok)/.exec(e.reason||''); if(!m) continue;
    const verdict=m[1];
    const nextState = i+1<list.length ? list[i+1].state : null;
    const key=e.layer+'|'+verdict+'|before:'+(e.state||'?')+'|after:'+(nextState||'?');
    claim[key]=(claim[key]||0)+1;
    if(verdict==='freeze'&&samples.length<8) samples.push({id:id.slice(0,40),at:e.at,before:e.state,after:nextState,nextAction:list[i+1]&&list[i+1].action,reason:(e.reason||'').slice(0,60)});
  }
}
console.log('CLAIM_MATRIX',JSON.stringify(Object.entries(claim).sort((a,b)=>b[1]-a[1]).slice(0,14),null,1));
console.log('FREEZE_CLAIM_SAMPLES',JSON.stringify(samples,null,1));
// 2) any item ever seen in frozen state (before_json.state==='frozen')?
const everFrozen={};
for(const [id,list] of byItem){ if(list.some(e=>e.state==='frozen')) everFrozen[list[0].layer]=(everFrozen[list[0].layer]||0)+1; }
console.log('ITEMS_EVER_FROZEN_BY_LAYER',JSON.stringify(everFrozen));
db.close();
