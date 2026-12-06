const fs=require('fs'),path=require('path');
const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T='team-2k12lgb650',U='usr-2m7b1144d9',A='agt-2m7buribzz';
// dropped texts: how many are absent from current block file
const base='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz';
const rows=fs.readFileSync(base+'/logs/scene-compaction.jsonl','utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
const byBlock={};for(const r of rows){(byBlock[r.block]=byBlock[r.block]||[]).push(r)}
let absent=0,present=0,totalTxt=0;
for(const [b,rs] of Object.entries(byBlock)){
  let file='';try{file=fs.readFileSync(path.join(base,'scene_blocks',b),'utf8')}catch{continue}
  for(const r of rs)for(const t of (r.droppedClaimTexts||[])){const k=String(t).trim().slice(0,25);totalTxt++;if(file.includes(k))present++;else absent++;}
}
console.log('DROPPED_TXT total='+totalTxt+' still_present='+present+' absent='+absent);
// l1_archive by day and reason
console.log('ARCHIVE_BY_DAY',JSON.stringify(all("select substr(created_time,1,10) d,reason,count(*) n from l1_archive where team_id=? and user_id=? group by d,reason order by d desc limit 24",T,U)));
// per-day introduction of near-dup pairs in l1_records
const per=all("select substr(created_time,1,10) d, count(*) n from l1_records where team_id=? and user_id=? group by d order by d desc limit 10",T,U);
console.log('L1_BY_DAY',JSON.stringify(per));
