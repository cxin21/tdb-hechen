
const fs=require('fs');
const files=['D:/TDB/data/logs/persona-injection.jsonl','D:/TDB/data/logs/persona-injection.jsonl.1'].filter(f=>fs.existsSync(f));
const rows=[];
for(const f of files){for(const l of fs.readFileSync(f,'utf8').split(/\r?\n/)){if(!l.trim())continue;try{rows.push(JSON.parse(l))}catch{}}}
const since=Date.parse('2026-11-19T04:51:52.867Z');
const w=rows.filter(r=>Date.parse(r.ts)>=since);
const t=w.filter(r=>r.identity==='team-2k12lgb650/usr-2m7b1144d9/agt-2m7buribzz');
console.log('target rows',t.length);
for(const r of t.slice(0,8)) console.log(JSON.stringify({ts:r.ts,pid:r.pid,event:r.event,sessionId:r.sessionId,chars:r.chars,hash:(r.hash||'').slice(0,10),cardHash:(r.cardHash||'').slice(0,10),section:r.section,reason:r.reason}));
console.log('--- pids',JSON.stringify([...new Set(t.map(r=>r.pid))]),'sessions',JSON.stringify([...new Set(t.map(r=>r.sessionId))]));
const recentSectionNoId=w.filter(r=>r.event==='section-read'&&!r.identity);
console.log('--- real section-read sample',JSON.stringify(recentSectionNoId.slice(-1)).slice(0,600));
const srWithHash=w.filter(r=>r.event==='section-read'&&/^[0-9a-f]{64}$/.test(r.cardHash||''));
console.log('section rows with 64hex cardHash',srWithHash.length,'ids',JSON.stringify([...new Set(srWithHash.map(r=>r.sessionId))]).slice(0,300));
for(const r of srWithHash.slice(-2)) console.log('srhash',JSON.stringify({ts:r.ts,pid:r.pid,sid:r.sessionId,cardHash:r.cardHash.slice(0,12),section:r.section,chars:r.chars,identity:r.identity}));
