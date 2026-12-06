const { DatabaseSync } = require('node:sqlite');
const d=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T='team-2k12lgb650',U='usr-2m7b1144d9',A='agt-2m7buribzz';
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{err:e.message}]}};
const norm=s=>String(s||'').toLowerCase().replace(/[\s，,、。；;"'\u201c\u201d]/g,'');
const rows=all("select record_id,content,version,created_time from l1_records where team_id=? and user_id=? and agent_id=?",T,U,A);
const g=new Map();
for(const r of rows){const k=norm(r.content).slice(0,60);if(!g.has(k))g.set(k,[]);g.get(k).push(r)}
const multi=[...g.entries()].filter(([,v])=>v.length>1);
console.log('ROWS',rows.length,'GROUPS_MULTI',multi.length,'EXTRA_ROWS',multi.reduce((a,[,v])=>a+v.length-1,0));
// for multi groups, check whether any pair has a similar/evolve edge
let withEdge=0,without=0;const idSets=[];
for(const [k,v] of multi){
  const ids=v.map(x=>x.record_id);
  const inList=ids.map(()=>'?').join(',');
  const e=all("select count(*) n from l1_links where (source_id in ("+inList+") and target_id in ("+inList+"))",...ids,...ids)[0].n||0;
  if(e>0)withEdge++;else{without++;idSets.push({n:v.length,ids:ids.slice(0,2),v0:(v[0].version),v1:(v[1].version)})}
}
console.log('MULTI_WITH_EDGE',withEdge,'WITHOUT_EDGE',without);
console.log('NOEDGE_SAMPLE',JSON.stringify(idSets.slice(0,6)));
// versions of no-edge dup rows
let liveDup=0;
for(const s of idSets) liveDup+=s.n;
console.log('LIVE_DUP_ROWS_IN_NOEDGE_GROUPS',liveDup);
