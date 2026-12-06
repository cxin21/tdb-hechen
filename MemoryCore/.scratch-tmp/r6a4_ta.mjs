import { readFileSync, existsSync } from 'node:fs';
const files=['D:/TDB/data/logs/persona-injection.jsonl','D:/TDB/data/logs/persona-injection.jsonl.1'];
let tall=0, withId=0, samples=[], events={};
for(const f of files){ if(!existsSync(f)) continue;
  for(const line of readFileSync(f,'utf8').split('\n')){ if(!line.trim()) continue;
    let r; try{ r=JSON.parse(line);}catch{ continue; }
    events[r.event]=(events[r.event]||0)+1;
    if(r.event==='turn-append'||r.event==='turn-skip'){ tall++;
      const id=r.identity; if(typeof id==='string'&&id.split('/').length===3) withId++;
      if(samples.length<3) samples.push({event:r.event, identity:id??null, keys:Object.keys(r).join(','), chars:r.chars, stateHash:r.stateHash, sessionId:r.sessionId, ts:r.ts});
    }
  }
}
console.log('EVENTS', JSON.stringify(events));
console.log('TURN_ROWS', tall, 'WITH_IDENTITY', withId);
console.log('SAMPLES', JSON.stringify(samples, null, 1));
