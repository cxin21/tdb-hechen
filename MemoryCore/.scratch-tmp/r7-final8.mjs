
import fs from 'node:fs';
const rd=p=>{try{return fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean)}catch{return[]}};
const base='D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz';
for(const f of [base+'.jsonl',base+'.jsonl.1',base+'.jsonl.2']){
  const rows=rd(f);
  console.log(f.split('/').pop(),'rows',rows.length,'inj',rows.filter(r=>r.kind==='injection').length,'first',rows[0]&&rows[0].ts,'last',(rows[rows.length-1]||{}).ts);
}
