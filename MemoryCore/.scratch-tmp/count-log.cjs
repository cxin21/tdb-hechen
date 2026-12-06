
const fs=require('fs');
const files=['D:/TDB/data/logs/persona-injection.jsonl','D:/TDB/data/logs/persona-injection.jsonl.1'].filter(f=>fs.existsSync(f));
const rows=[];
for(const f of files){for(const l of fs.readFileSync(f,'utf8').split(/\r?\n/)){if(!l.trim())continue;try{rows.push(JSON.parse(l))}catch{}}}
const since=Date.parse('2026-11-19T04:51:52.867Z');
const w=rows.filter(r=>Date.parse(r.ts)>=since);
const cnt=(arr,fn)=>{const m={};for(const r of arr){const k=fn(r);m[k]=(m[k]||0)+1}return m};
const hasId=r=>!!(r.team&&r.user);
console.log('files',files.length,'rows total',rows.length,'window',w.length);
console.log('win by event',JSON.stringify(cnt(w,r=>r.event)),'filesize',files.map(f=>fs.statSync(f).size));
console.log('win noIdentity',w.filter(r=>!hasId(r)).length,'withIdentity',w.filter(hasId).length);
console.log('win events with identity',JSON.stringify(cnt(w.filter(hasId),r=>r.event)));
const cbW=w.filter(r=>r.event==='card-bound');
console.log('card-bound win',cbW.length,'chars>0',cbW.filter(r=>(r.chars||0)>0).length,'chars0',cbW.filter(r=>(r.chars||0)===0).length);
console.log('card-bound sample',JSON.stringify(cbW.slice(-2)).slice(0,900));
const srW=w.filter(r=>r.event==='section-read');
console.log('section-read win',srW.length,'withCardHash',srW.filter(r=>/^[0-9a-f]{64}$/.test(r.cardHash||'')).length);
console.log('sr sample',JSON.stringify(srW.slice(-1)).slice(0,700));
console.log('sr sessions',JSON.stringify(cnt(srW,r=>r.sessionId))); 
console.log('cb sessions',JSON.stringify(cnt(cbW,r=>r.sessionId)));
console.log('cb hashes',JSON.stringify([...new Set(cbW.map(r=>r.hash))].slice(0,6)));
console.log('sr cardHashes',JSON.stringify([...new Set(srW.map(r=>r.cardHash).filter(Boolean))].slice(0,6)));
console.log('all-time events',JSON.stringify(cnt(rows,r=>r.event)));
console.log('all-time noIdentity',rows.filter(r=>!hasId(r)).length);
