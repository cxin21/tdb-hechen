const fs=require('fs');
const p='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz/logs/scene-compaction.jsonl';
const rows=fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
const hs={};for(const r of rows){const h=r.ts.slice(0,13);hs[h]=(hs[h]||{n:0,ts:new Set(),dc:0,de:0});hs[h].n++;hs[h].ts.add(r.ts);hs[h].dc+=r.droppedClaims||0;hs[h].de+=r.droppedEvents||0;}
console.log('HOURLY',Object.entries(hs).sort().map(([h,v])=>h+' rows='+v.n+' passes='+v.ts.size+' dc='+v.dc+' de='+v.de).join('\n'));
console.log('MIN_TS',rows[0].ts,'MAX_TS',rows[rows.length-1].ts,'ROWS',rows.length);
