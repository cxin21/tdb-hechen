const fs=require('fs'),path=require('path');
const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const base='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz';
const rows=fs.readFileSync(base+'/logs/scene-compaction.jsonl','utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
const byBlock={};for(const r of rows){(byBlock[r.block]=byBlock[r.block]||[]).push(r)}
let distinctAll=new Set(), absentDistinct=new Set(), presentDistinct=new Set();
for(const [b,rs] of Object.entries(byBlock)){
  let file='';try{file=fs.readFileSync(path.join(base,'scene_blocks',b),'utf8')}catch{continue}
  for(const r of rs)for(const t of (r.droppedClaimTexts||[])){const k=String(t).trim();distinctAll.add(k);if(file.includes(k.slice(0,25)))presentDistinct.add(k);else absentDistinct.add(k);}
}
console.log('DISTINCT_DROPPED='+distinctAll.size+' still_in_file='+presentDistinct.size+' GONE='+absentDistinct.size);
const gone=[...absentDistinct].sort((a,b)=>b.length-a.length);
console.log('LONGEST_GONE='+gone[0].length+' chars: '+JSON.stringify(gone[0].slice(0,120)));
console.log('SAMPLE_GONE', JSON.stringify(gone.slice(0,4).map(s=>s.slice(0,70))));
// L1 pair detail
for(const id of ['m_1795160901488_c86257a3','m_d17f71aae4e615befeb551ea']){
  const r=all("select record_id,version,session_key,session_id,type,created_time,length(content) L,substr(content,1,50) c from l1_records where record_id=?",id)[0];
  console.log('REC',JSON.stringify(r));
  console.log('  LINKS',JSON.stringify(all("select source_id,target_id,type,strength from l1_links where source_id=? or target_id=?",id,id)));
}
