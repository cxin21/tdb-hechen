const fs=require('fs');
const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const all=(s,...p)=>{try{return d.prepare(s).all(...p)}catch(e){return [{error:e.message}]}};
const T='team-2k12lgb650',U='usr-2m7b1144d9',A='agt-2m7buribzz';
const p='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/logs/scene-compaction.jsonl';
const rows=fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
// (a) how many dropped claim texts are duplicates across passes (same text dropped repeatedly)
const cnt={};let total=0;
for(const r of rows) for(const t of (r.droppedClaimTexts||[])){const k=String(t).trim().slice(0,60);cnt[k]=(cnt[k]||0)+1;total++;}
const dups=Object.entries(cnt).filter(([,n])=>n>1).sort((a,b)=>b[1]-a[1]);
console.log('DROPPED_TEXTS total='+total+' distinct='+Object.keys(cnt).length+' repeated_groups='+dups.length+' repeated_instances='+dups.reduce((s,[,n])=>s+n,0));
for(const [t,n] of dups.slice(0,6)) console.log('  x'+n,JSON.stringify(t.slice(0,70)));
// (b) soul_ledger merge-ish reasons
const reasons=all("select action, reason from soul_ledger where team_id=? and user_id=? and agent_id=?",T,U,A);
const buckets={};for(const r of reasons){const k=(r.action||'?')+' | '+(r.reason||'').replace(/[0-9a-f]{6,}/g,'<id>').replace(/\d+/g,'<n>').slice(0,48);buckets[k]=(buckets[k]||0)+1;}
console.log('LEDGER_TOP');
for(const [k,v] of Object.entries(buckets).sort((a,b)=>b[1]-a[1]).slice(0,14)) console.log('  '+v+'  '+k);
// (c) persona merges
const mm=all("select count(*) n from soul_persona where team_id=? and user_id=? and agent_id=? and merged_into is not null and merged_into<>''",T,U,A);
console.log('PERSONA merged_into_rows',JSON.stringify(mm));
const sim=all("select action,count(*) n from soul_ledger where team_id=? and user_id=? and agent_id=? group by action order by n desc",T,U,A);
console.log('LEDGER_ACTIONS',JSON.stringify(sim));
