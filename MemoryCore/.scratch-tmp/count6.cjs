
const fs=require('fs');
const jf=['D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.jsonl','D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.1.jsonl'];
const j=[];for(const f of jf){for(const l of fs.readFileSync(f,'utf8').split(/\r?\n/)){if(l.trim())try{j.push(JSON.parse(l))}catch{}}}
const since=Date.parse('2026-11-19T04:51:52.867Z');
const w=j.filter(r=>Date.parse(r.ts)>=since&&r.kind!=='injection');
console.log('non-injection window rows',w.length);
console.log('sample',JSON.stringify(w.slice(-1)).slice(0,700));
const soul=w.filter(r=>r.soul);
console.log('rows with soul',soul.length);
if(soul.length) console.log('soul sample',JSON.stringify(soul[soul.length-1].soul).slice(0,400));
const cardAll=j.filter(r=>r.kind==='injection'&&r.card);
console.log('card rows all-time',cardAll.length,'without sessionKey',cardAll.filter(r=>!r.sessionKey).length,'with',cardAll.filter(r=>r.sessionKey).length);
