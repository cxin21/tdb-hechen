
import fs from 'node:fs';
const rows=fs.readFileSync('D:/TDB/data/logs/persona-injection.jsonl','utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
const c={}; for(const r of rows) c[r.event]=(c[r.event]||0)+1;
console.log('events', JSON.stringify(c));
const skip=rows.filter(r=>r.event==='turn-skip');
console.log('turn-skip', skip.length, JSON.stringify(skip.slice(-3)));
const ta=rows.filter(r=>r.event==='turn-append');
console.log('turn-append chars set', JSON.stringify([...new Set(ta.map(r=>r.chars))]));
console.log('ta sessions', new Set(ta.map(r=>r.sessionId)).size);
