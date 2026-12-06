
const fs=require('fs');
const files=['D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.jsonl','D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.1.jsonl'].filter(f=>fs.existsSync(f));
const rows=[];
for(const f of files){for(const l of fs.readFileSync(f,'utf8').split(/\r?\n/)){if(!l.trim())continue;try{rows.push(JSON.parse(l))}catch{}}}
const since=Date.parse('2026-11-19T04:51:52.867Z');
const w=rows.filter(r=>Date.parse(r.ts)>=since);
const cnt=(arr,fn)=>{const m={};for(const r of arr){const k=fn(r);m[k]=(m[k]||0)+1}return m};
console.log('files',files.length,'rows',rows.length,'window',w.length);
console.log('kinds',JSON.stringify(cnt(w,r=>r.kind)));
const inj=w.filter(r=>r.kind==='injection');
console.log('injection rows',inj.length);
console.log('keys sample',JSON.stringify(Object.keys(inj[0]||{})));
for(const r of inj.slice(-4)) console.log(JSON.stringify({ts:r.ts,sessionKey:r.sessionKey,turn:r.turn,card:r.card,volatile:r.volatile,usage:r.usage}));
const cardRows=inj.filter(r=>r.card&&r.card.hash);
console.log('cardRows',cardRows.length,'sessionKeys',JSON.stringify([...new Set(cardRows.map(r=>r.sessionKey))]).slice(0,400));
const usageRows=inj.filter(r=>r.usage);
console.log('usageRows',usageRows.length,'matchedLinesDist',JSON.stringify(cnt(usageRows,r=>String(r.usage.matchedLines))),'overlapDist',JSON.stringify(cnt(usageRows,r=>String(r.usage.overlapPct))));
const soul=w.filter(r=>r.kind==='recall'&&r.soul);
console.log('recallSoul rows',soul.length,'sample',JSON.stringify(soul.slice(-1)).slice(0,500));
