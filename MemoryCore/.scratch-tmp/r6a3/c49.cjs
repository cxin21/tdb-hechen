const fs=require('fs');
const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T='team-2k12lgb650',U='usr-2m7b1144d9',A='agt-2m7buribzz';
const base='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz';
const rows=fs.readFileSync(base+'/logs/scene-compaction.jsonl','utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l));
const gone=[];
for(const r of rows){let f='';try{f=fs.readFileSync(base+'/scene_blocks/'+r.block,'utf8')}catch{continue}
 for(const t of (r.droppedClaimTexts||[])){const k=String(t).trim();if(!k)continue;const head=k.slice(0,20);if(!f.includes(head)&&!gone.includes(k))gone.push(k)}}
console.log('GONE_TOTAL',gone.length);
// deterministic sample of 40 spread across the list
const step=Math.max(1,Math.floor(gone.length/40));
const sample=[];for(let i=0;i<gone.length&&sample.length<40;i+=step)sample.push(gone[i]);
let hitAny=0,hitL1=0,hitL0=0,hitArch=0;const missing=[];
for(const s of sample){
  const q=s.slice(0,20);
  const l1=all("select count(*) n from l1_records where team_id=? and instr(content,?)>0",T,q)[0].n||0;
  const ar=all("select count(*) n from l1_archive where team_id=? and instr(data,?)>0",T,q)[0].n||0;
  const l0=all("select count(*) n from l0_conversations where team_id=? and instr(message_text,?)>0",T,q)[0].n||0;
  if(l1)hitL1++; if(ar)hitArch++; if(l0)hitL0++;
  if(l1||ar||l0)hitAny++; else missing.push(s.slice(0,45));
}
console.log('SAMPLE',sample.length,'recoverableAnywhere',hitAny,'inL1',hitL1,'inArchive',hitArch,'inL0',hitL0,'missing',missing.length);
console.log('MISSING_SAMPLE',JSON.stringify(missing.slice(0,10)));
console.log('L1_24H_SESSIONS',JSON.stringify(all("select count(*) n, count(distinct session_key) s from l1_records where team_id=? and user_id=? and agent_id=? and created_time>='2026-11-19T11:04:51.317Z'",T,U,A)));
console.log('SCENE_ROWS_TODAY',rows.length,'firstTs',rows[0]&&rows[0].ts,'lastTs',rows[rows.length-1]&&rows[rows.length-1].ts);
const byHour={};for(const r of rows){const h=(r.ts||'').slice(11,13);byHour[h]=(byHour[h]||0)+1}
console.log('ROWS_BY_HOUR',JSON.stringify(byHour));
