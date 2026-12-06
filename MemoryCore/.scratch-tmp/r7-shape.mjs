
import fs from 'node:fs';
const stem='recall-journal-team-2k12lgb650-agt-2m7buribzz';
const files=['D:/TDB/data/logs/recall/'+stem+'.jsonl','D:/TDB/data/logs/recall/'+stem+'.1.jsonl'];
let n=0;
for(const f of files) for(const line of fs.readFileSync(f,'utf8').split('\n')){
  if(!line.trim())continue; let p; try{p=JSON.parse(line)}catch{continue}
  if(p.kind!=='injection') continue;
  if(n<3){ console.log(JSON.stringify({keys:Object.keys(p), card:p.card, cardHash:p.cardHash, soul:p.soul})); n++; }
}
console.log('done');
