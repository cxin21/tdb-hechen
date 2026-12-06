import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
// 1. card text check
const snap=db.prepare("SELECT version,payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC LIMIT 1").get(...T);
const pl=JSON.parse(snap.payload_json);
console.log('CARD_VERSION',snap.version,'HAS_REPAIR_TEXT',pl.text.includes('后来补上了'),'HAS_ZHICHI',pl.text.includes('我只回了话'));
const m=pl.text.split('\n').filter(l=>l.includes('后来补上了'));
console.log('REPAIR_LINES_ON_CARD',m.length); m.forEach(x=>console.log('  >',x.trim().slice(0,110)));
// 2. repair claim evidence: which episodes back hx-fb6f321309fa
for(const id of ['relationship:hx-fb6f321309fa','relationship:hx-b6d0931e0c94']){
  const row=db.prepare("SELECT evidence_json,days_json,meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=?").get(...T,id);
  let ev=[];try{ev=JSON.parse(row.evidence_json||'[]')}catch{}
  console.log('ITEM',id,'ev',JSON.stringify(ev.slice(0,4)));
  for(const e of ev.slice(0,3)){
    const ep=db.prepare("SELECT episode_id,session_id,substr(at,1,19) at,substr(coalesce(said,''),1,90) said,substr(coalesce(aftermath,''),1,110) aft,kind FROM soul_episodes WHERE episode_id=?").get(e);
    console.log('   EP',e,'|at',ep?.at,'|said',ep?.said,'|aft',ep?.aft);
  }
}
// 3. zombies recount
const z=db.prepare("SELECT COUNT(*) c FROM soul_persona WHERE (state='active' OR state='degraded') AND valid_to IS NOT NULL AND valid_to<>''").get();
console.log('ZOMBIES_NOW',z.c);
const zl=db.prepare("SELECT layer,state,COUNT(*) c FROM soul_persona WHERE (state='active' OR state='degraded') AND valid_to IS NOT NULL AND valid_to<>'' GROUP BY layer,state").all();
console.log('ZOMBIE_BY_LAYER',JSON.stringify(zl));
// 4. relationship admit repetition
const rep=db.prepare("SELECT item_id,COUNT(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action='admit' AND layer='relationship' GROUP BY item_id HAVING c>1 ORDER BY c DESC LIMIT 5").all(...T);
console.log('REL_ADMIT_REPEAT',JSON.stringify(rep));
db.close();
