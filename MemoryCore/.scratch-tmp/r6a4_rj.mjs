import { readFileSync, existsSync } from 'node:fs';
const fs=['D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.jsonl','D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.1.jsonl'];
let n=0, withTurn=0, withTurnChars=0, withSessionInitHash=0; const samples=[];
for(const f of fs){ if(!existsSync(f)) continue;
  for(const line of readFileSync(f,'utf8').split('\n')){ if(!line.trim()) continue;
    let r; try{ r=JSON.parse(line);}catch{continue;}
    n++;
    const t=r.turn, tc=r.soul?.turnChars, h=r.soul?.sessionInit?.hash;
    if(typeof t==='number') withTurn++;
    if(typeof tc==='number') withTurnChars++;
    if(typeof h==='string'&&h!=='') withSessionInitHash++;
    if(samples.length<2) samples.push({keys:Object.keys(r).join(','), soulKeys:r.soul?Object.keys(r.soul).join(','):null, turn:t??null, turnChars:tc??null, sessionInit:r.soul?.sessionInit??null, sessionKey:r.sessionKey??null});
  }
}
console.log('N',n,'WITH_TURN',withTurn,'WITH_TURNCHARS',withTurnChars,'WITH_SESSIONINITHASH',withSessionInitHash);
console.log('SAMPLES', JSON.stringify(samples,null,1));
