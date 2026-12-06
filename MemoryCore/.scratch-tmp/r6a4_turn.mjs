import { readFileSync, existsSync } from 'node:fs';
const files=['D:/TDB/data/logs/persona-injection.jsonl','D:/TDB/data/logs/persona-injection.jsonl.1'];
const from=Date.parse('2026-11-20T04:45:00Z');
const ta=[];
for(const f of files){ if(!existsSync(f)) continue;
  for(const line of readFileSync(f,'utf8').split('\n')){ if(!line.trim()) continue;
    let r; try{ r=JSON.parse(line);}catch{ continue; }
    if(r.event==='turn-append' && Date.parse(r.ts)>=from) ta.push(r);
  }
}
ta.sort((a,b)=>String(a.ts).localeCompare(String(b.ts)));
console.log('TA_6H', ta.length, 'DISTINCT_STATEHASH', new Set(ta.map(r=>r.stateHash)).size);
console.log('STATEHASHES', JSON.stringify([...new Set(ta.map(r=>r.stateHash))]));
console.log('CHARS_SET', JSON.stringify([...new Set(ta.map(r=>r.chars))].sort((a,b)=>a-b)));
console.log('SESSIONS', new Set(ta.map(r=>r.sessionId)).size);
console.log('LAST3', JSON.stringify(ta.slice(-3).map(r=>({ts:r.ts,sessionId:r.sessionId,turn:r.turn,chars:r.chars,stateHash:r.stateHash,dynamicText:r.dynamicText,asOf:r.asOf})),null,1));
console.log('HAS_PERSONACHARS', ta.filter(r=>'personaChars' in r).length);
