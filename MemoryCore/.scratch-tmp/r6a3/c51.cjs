const fs=require('fs');
const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T='team-2k12lgb650',U='usr-2m7b1144d9',A='agt-2m7buribzz';
const base='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz';
const rows=fs.readFileSync(base+'/logs/scene-compaction.jsonl','utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l));
const byHour={};
for(const r of rows){const h=(r.ts||'').slice(11,13);const sec=(r.ts||'').slice(0,19);byHour[h]=byHour[h]||{};byHour[h][sec]=(byHour[h][sec]||0)+1}
const summary={};
for(const h of Object.keys(byHour).sort()){const secs=Object.keys(byHour[h]);summary[h]={rows:Object.values(byHour[h]).reduce((a,b)=>a+b,0),distinctSeconds:secs.length,maxBlocksPerSecond:Math.max(...Object.values(byHour[h]))}}
console.log('L2_PASS_CLUSTERS',JSON.stringify(summary));
// distinctive token recovery for dead claims
const tok=[['#92 确定性自动采纳门立票挂 blockedBy #91 后 parked','blockedBy'],['灵魂价值锚生命周期：唯一写路径 upsertValue（sqlite.ts:2398）→anchor','upsertValue'],['技能前缀由 ncc- 改为 nccdev-','nccdev'],['本机全量门（typecheck+vitest）必须串行','typecheck'],['相似合并阈值 cosine 0.65','0.65'],['POST rest/pc/doc/info','rest/pc/doc/info']];
for(const [c,t] of tok){
  const l1=all("select count(*) n from l1_records where team_id=? and instr(content,?)>0",T,t)[0].n||0;
  const ar=all("select count(*) n from l1_archive where team_id=? and instr(data,?)>0",T,t)[0].n||0;
  const l0=all("select count(*) n from l0_conversations where team_id=? and instr(message_text,?)>0",T,t)[0].n||0;
  console.log('TOK',JSON.stringify(t),'l1',l1,'arch',ar,'l0',l0);
}
console.log('L1_BY_HOUR',JSON.stringify(all("select substr(created_time,1,13) h,count(*) n from l1_records where team_id=? and user_id=? and agent_id=? and created_time>='2026-11-20T00' group by h order by h",T,U,A)));
