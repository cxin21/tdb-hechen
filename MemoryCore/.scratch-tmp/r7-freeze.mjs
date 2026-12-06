
import fs from 'node:fs';
const rows=fs.readFileSync('D:/TDB/data/logs/persona-injection.jsonl','utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
for (const sid of ['session-9b404d96','session-89dd8661','session-b2e8785f']) {
  const rs=rows.filter(r=>r.sessionId&&r.sessionId.startsWith(sid)&&r.cardHash);
  const byHash={};
  for(const r of rs){ if(!byHash[r.cardHash]) byHash[r.cardHash]=[]; byHash[r.cardHash].push(r.ts); }
  console.log('==',sid,'rows',rs.length,'hashes',Object.keys(byHash).length);
  for(const [h,ts] of Object.entries(byHash)) console.log('   ',h.slice(0,8),'n='+ts.length,'first',ts[0],'last',ts[ts.length-1]);
}
