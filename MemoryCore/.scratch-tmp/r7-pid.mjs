
import fs from 'node:fs';
const rows=fs.readFileSync('D:/TDB/data/logs/persona-injection.jsonl','utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
const ta=rows.filter(r=>r.event==='turn-append');
const byPid={}; for(const r of ta) byPid[r.pid]=(byPid[r.pid]||0)+1;
console.log('turn-append by pid', JSON.stringify(byPid));
const cur=ta.filter(r=>r.pid===38692);
console.log('cur pid rows',cur.length, JSON.stringify(cur.slice(-2).map(r=>({ts:r.ts,hasState:r.state!==undefined,hasPC:r.personaChars!==undefined,chars:r.chars}))));
