import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const tick=db.prepare("SELECT item_id,action,evidence_json,reason FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND at LIKE '2026-11-20T14:36:10.897%'").all(...T);
const adm=tick.filter(t=>t.action==='admit'), frz=tick.filter(t=>t.action==='freeze'), inv=tick.filter(t=>t.action==='invalidate');
const evOf=(rows)=>new Set(rows.flatMap(r=>{try{return JSON.parse(r.evidence_json||'[]')}catch{return []}}));
const ea=evOf(adm), ef=evOf(frz);
console.log('ADM_ev',ea.size,'FRZ_ev',ef.size,'INTERSECT',[...ea].filter(x=>ef.has(x)).length);
console.log('FRZ_ITEM_FORMS');
for(const f of frz.slice(0,4)){
  const row=db.prepare("SELECT item_id,state,weight,valid_to,substr(text,1,60) t,meta_json,days_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=?").get(...T,f.item_id);
  console.log(' F',f.item_id,'|',row?.t,'| days',row?.days_json,'| vt',row?.valid_to?.slice(0,19));
}
console.log('ADM_ITEM_FORMS');
for(const a of adm.slice(0,4)){
  const row=db.prepare("SELECT item_id,state,weight,valid_to,substr(text,1,60) t,meta_json,days_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=?").get(...T,a.item_id);
  let m={};try{m=JSON.parse(row?.meta_json||'{}')}catch{}
  console.log(' A',a.item_id,'|',row?.t,'| days',row?.days_json,'| obj',m.object,'| src',m.source);
}
// does frozen text equal admitted text (same fact re-minted)?
const txt=(id)=>db.prepare("SELECT text FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=?").get(...T,id)?.text||'';
const ft=new Set(frz.map(f=>txt(f.item_id)));
let same=0; for(const a of adm) if(ft.has(txt(a.item_id))) same++;
console.log('EXACT_SAME_TEXT',same,'/',adm.length);
db.close();
