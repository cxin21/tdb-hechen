const fs=require('fs');
const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T='team-2k12lgb650',U='usr-2m7b1144d9',A='agt-2m7buribzz';
const p='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/logs/scene-compaction.jsonl';
const rows=fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
const runs=new Set(rows.map(r=>r.ts));
console.log('DISTINCT_RUN_TS',runs.size,'ROWS',rows.length);
const perBlock={};for(const r of rows){(perBlock[r.block]=perBlock[r.block]||new Set()).add(r.ts)}
console.log('PER_BLOCK_DISTINCT_TS',Object.entries(perBlock).map(([b,s])=>b.slice(0,26)+':'+s.size).sort().join(' | '));
// distinct runs since 10:23
const since=[...runs].filter(t=>t>='2026-11-20T10:23').sort();
console.log('RUNS_SINCE_1023',since.length,'first',since[0],'last',since[since.length-1]);
// first/last run today
const today=[...runs].filter(t=>t>='2026-11-20T00:00').sort();
console.log('RUNS_TODAY',today.length,'first',today[0],'last',today[today.length-1]);
// persona merge dimension
console.log('LEDGER_MERGE',JSON.stringify(all("select count(*) n from soul_ledger where team_id=? and user_id=? and agent_id=? and action='merge'",T,U,A)));
console.log('MERGED_STATE',JSON.stringify(all("select count(*) n from soul_persona where state='merged'",[])));
console.log('MERGED_INTO_NONNULL',JSON.stringify(all("select count(*) n from soul_persona where merged_into is not null and merged_into<>''",[])));
// relationship active-but-superseded
console.log('REL_ACTIVE_SUP',JSON.stringify(all("select state,count(*) n,sum(case when valid_to is not null and valid_to<>'' then 1 else 0 end) with_to from soul_persona where team_id=? and user_id=? and agent_id=? and layer='relationship' group by state",T,U,A)));
