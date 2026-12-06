import { readFileSync, existsSync } from 'node:fs';
const files=['D:/TDB/data/logs/persona-injection.jsonl','D:/TDB/data/logs/persona-injection.jsonl.1'];
const rows=[];
for(const f of files){ if(!existsSync(f)) continue;
  for(const line of readFileSync(f,'utf8').split('\n')){ if(!line.trim()) continue;
    let r; try{ r=JSON.parse(line);}catch{ continue; }
    if(r.event==='card-bound-failed') rows.push(r);
  }
}
rows.sort((a,b)=>String(a.ts).localeCompare(String(b.ts)));
const byReason={}, byId={};
for(const r of rows){ byReason[r.reason]=(byReason[r.reason]||0)+1;
  const id = typeof r.identity==='string'? r.identity : 'NO_IDENTITY';
  byId[id]=(byId[id]||0)+1; }
console.log('CBF_TOTAL', rows.length);
console.log('BY_REASON', JSON.stringify(byReason));
console.log('FIRST', rows[0]?.ts, 'LAST', rows[rows.length-1]?.ts);
console.log('LAST5', JSON.stringify(rows.slice(-5).map(r=>({ts:r.ts,reason:r.reason,failStatus:r.failStatus,identity:r.identity??null,keptVersion:r.keptVersion,keys:Object.keys(r).join(',')})), null, 1));
const prod = rows.filter(r=>r.identity==='team-2k12lgb650/usr-2m7b1144d9/agt-2m7buribzz');
console.log('PROD_CBF', prod.length, 'LAST_PROD', prod.length? prod[prod.length-1].ts : null);
console.log('IDENTITIES', JSON.stringify(Object.entries(byId).slice(0,10)));
