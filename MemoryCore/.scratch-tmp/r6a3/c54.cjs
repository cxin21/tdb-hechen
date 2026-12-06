const fs=require('fs');
const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T='team-2k12lgb650';
const base='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz';
const rows=fs.readFileSync(base+'/logs/scene-compaction.jsonl','utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l));
const blocks={};for(const f of fs.readdirSync(base+'/scene_blocks')){if(f.endsWith('.md'))blocks[f]=fs.readFileSync(base+'/scene_blocks/'+f,'utf8')}
// repeat-drop analysis
const seen=new Map();
let totalDrops=0;
for(const r of rows){for(const t of (r.droppedClaimTexts||[])){const k=String(t).trim();if(!k)continue;totalDrops++;seen.set(k,(seen.get(k)||0)+1)}}
const repeated=[...seen.entries()].filter(([,n])=>n>1);
console.log('DROP_RECORDS',totalDrops,'DISTINCT',seen.size,'REPEATED_CLAIMS',repeated.length,'maxRepeat',Math.max(...seen.values()));
console.log('TOP_REPEATED',JSON.stringify(repeated.sort((a,b)=>b[1]-a[1]).slice(0,5).map(([k,n])=>({n,k:k.slice(0,60)}))));
// longest substring recovery for 25 distinct dropped claims (spread)
const list=[...seen.keys()];
const step=Math.max(1,Math.floor(list.length/25));
const sample=[];for(let i=0;i<list.length&&sample.length<25;i+=step)sample.push(list[i]);
function foundLen(claim){
  // find longest prefix length (>=8) present in any tier
  const cands=[];
  for(let L=Math.min(claim.length,28);L>=8;L-=4)cands.push(L);
  for(const L of cands){
    const sub=claim.slice(0,L).replace(/'/g,"''");
    const h1=all("select count(*) n from l1_records where team_id=? and instr(content,?)>0",T,sub)[0].n||0;
    const h0=all("select count(*) n from l0_conversations where team_id=? and instr(message_text,?)>0",T,sub)[0].n||0;
    const ha=all("select count(*) n from l1_archive where team_id=? and instr(data,?)>0",T,sub)[0].n||0;
    if(h1||h0||ha)return L;
  }
  return 0;
}
const res=[];for(const s of sample)res.push({len:s.length,rec:foundLen(s),claim:s.slice(0,40)});
const dist={0:0,8:0,12:0,16:0,20:0,24:0,'28+':0};for(const r of res){if(r.rec===0)dist[0]++;else if(r.rec>=28)dist['28+']++;else dist[r.rec]=(dist[r.rec]||0)+1}
console.log('RECOVER_DIST',JSON.stringify(dist),'sample',res.length);
console.log('ZERO_SAMPLE',JSON.stringify(res.filter(r=>r.rec===0).slice(0,8).map(r=>({len:r.len,claim:r.claim}))));
// L2 passes per hour (block-seconds) already have; count runs assuming all 15 blocks per pass
