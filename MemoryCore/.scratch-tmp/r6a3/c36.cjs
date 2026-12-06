const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T='team-2k12lgb650',U='usr-2m7b1144d9',A='agt-2m7buribzz';
const DECL=new Set(['boundary','values','narrative']);
const rows=all("select item_id,layer,state,valid_from,valid_to,meta_json from soul_persona where team_id=? and user_id=? and agent_id=?",T,U,A);
const per={};
for(const r of rows){
  const hasSup=typeof r.meta_json==='string'&&r.meta_json.includes('supersededBy');
  const declared=DECL.has(r.layer);
  const stateOk = r.state==='active'||r.state==='degraded'||(r.state==='frozen'&&declared&&!hasSup);
  const vtOk = !r.valid_to || (declared&&r.state==='frozen'&&!hasSup);
  const k=r.layer; per[k]=per[k]||{total:0,pass:0,withTo:0};
  per[k].total++; if(r.valid_to)per[k].withTo++; if(stateOk&&vtOk)per[k].pass++;
}
console.log('CARD_ELIGIBLE_BY_LAYER');
for(const [k,v] of Object.entries(per).sort()) console.log('  '+k.padEnd(13)+' total='+v.total+' with_valid_to='+v.withTo+' card_pass='+v.pass);
// dual write adoption: updated_at day vs valid_to non-null
console.log('WITH_TO_BY_UPDATED_DAY',JSON.stringify(all("select substr(updated_at,1,10) d,count(*) n from soul_persona where team_id=? and user_id=? and agent_id=? and valid_to is not null and valid_to<>'' group by d order by d",T,U,A)));
console.log('ALL_BY_UPDATED_DAY',JSON.stringify(all("select substr(updated_at,1,10) d,count(*) n from soul_persona where team_id=? and user_id=? and agent_id=? group by d order by d",T,U,A)));
