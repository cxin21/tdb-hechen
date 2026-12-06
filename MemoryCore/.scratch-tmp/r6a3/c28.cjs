const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T="team-2k12lgb650",U="usr-2m7b1144d9",A="agt-2m7buribzz";
// rows sharing the boundary timestamps
for(const ts of ["2026-11-11T09:11:00.570Z","2026-11-12T04:09:54.297Z","2026-11-16T08:14:30.341Z","2026-11-18T07:33:11.967Z"]){
  const r=all("select item_id,layer,state,valid_from,valid_to from soul_persona where team_id=? and user_id=? and agent_id=? and (valid_from=? or valid_to=?) order by valid_from",T,U,A,ts,ts);
  console.log('TS',ts,'n='+r.length);
  for(const x of r) console.log('   ',x.item_id,x.layer,x.state,'from',x.valid_from,'to',x.valid_to);
}
// card reachability simulation for values layer
const vals=all("select item_id,state,valid_from,valid_to,meta_json from soul_persona where team_id=? and user_id=? and agent_id=? and layer='values'",T,U,A);
let pass=0,blocked=[];
for(const v of vals){
  const hasSup=typeof v.meta_json==='string' && v.meta_json.includes('supersededBy');
  const stateOk = v.state==='active'||v.state==='degraded'||(v.state==='frozen'&&!hasSup);
  const vtOk = !v.valid_to || (v.state==='frozen'&&!hasSup);
  if(stateOk&&vtOk) pass++; else blocked.push(v.item_id+'/'+v.state+'/to='+v.valid_to+'/sup='+hasSup+'/stateOk='+stateOk);
}
console.log('VALUES total='+vals.length+' card_pass='+pass+' blocked='+blocked.length);
for(const b of blocked) console.log('  BLOCKED',b);
// human layer same
const hs=all("select item_id,state,valid_from,valid_to,meta_json from soul_persona where team_id=? and user_id=? and agent_id=? and layer='human'",T,U,A);
let hp=0,hb=[];
for(const v of hs){const hasSup=typeof v.meta_json==='string'&&v.meta_json.includes('supersededBy');
 const stateOk=v.state==='active'||v.state==='degraded'; const vtOk=!v.valid_to;
 if(stateOk&&vtOk)hp++; else hb.push(v.item_id+'/'+v.state+'/to='+(v.valid_to||'null')+'/sup='+hasSup);}
console.log('HUMAN total='+hs.length+' card_pass='+hp+' blocked='+hb.length);
for(const b of hb) console.log('  BLOCKED',b);
