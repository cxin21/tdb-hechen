const fs=require('fs');
const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T='team-2k12lgb650',U='usr-2m7b1144d9';
const base='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz';
const rows=fs.readFileSync(base+'/logs/scene-compaction.jsonl','utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l));
const gone=[];
for(const r of rows){let f='';try{f=fs.readFileSync(base+'/scene_blocks/'+r.block,'utf8')}catch{continue}
 for(const t of (r.droppedClaimTexts||[])){const k=String(t).trim();if(k&&!f.includes(k.slice(0,25))&&!gone.includes(k))gone.push(k)}}
console.log('GONE_DISTINCT',gone.length);
const probe=gone.slice(0,6);
for(const p of probe){
  const frag=p.slice(0,18).replace(/'/g,"''");
  const a=all("select count(*) n from l1_records where team_id=? and content like '%'||?||'%'",T,frag)[0].n;
  const b=gone.length? all("select count(*) n from l1_records where team_id=? and instr(content,?)>0",T,p.slice(0,18))[0].n :0;
  console.log('PROBE',JSON.stringify(p.slice(0,40)),'l1_hits',a,b);
}
// L2 pass rate
console.log('PASS_PER_HOUR',JSON.stringify(all("select 1 x")));
