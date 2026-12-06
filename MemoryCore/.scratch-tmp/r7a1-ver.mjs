import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const snaps=db.prepare("SELECT id,ts,version,payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts ASC").all(...T);
const byVer=new Map();
for(const s of snaps){ let p; try{p=JSON.parse(s.payload_json)}catch{continue} if(!p||typeof p.text!=='string')continue;
  const h=createHash('sha256').update(p.text,'utf8').digest('hex');
  const arr=byVer.get(s.version)||[]; arr.push({id:s.id,ts:s.ts,chars:p.chars??p.text.length,h}); byVer.set(s.version,arr); }
const R=fs.readFileSync('D:/TDB/data/logs/soul-card-renders.jsonl','utf8').split(/[\r\n]+/).filter(Boolean).map(x=>JSON.parse(x));
let match=0, mismatch=0, noVer=0;
const bad=new Map();
for(const r of R){
  const list=byVer.get(r.version); if(!list||!list.length){noVer++; continue;}
  const hit=list.some(s=>s.h===r.textHash);
  if(hit) match++; else { mismatch++; const e=bad.get(r.version)||{n:0,sample:[],snapChars:[...new Set(list.map(s=>s.chars))]}; e.n++; e.sample.push(r.ts.slice(11,19)+'/'+r.chars); bad.set(r.version,e); }
}
console.log('RENDERS',R.length,'MATCH_SNAPSHOT',match,'NOT_IN_ANY_SNAPSHOT_OF_SAME_VERSION',mismatch,'NO_SNAPSHOT',noVer);
for(const [v,e] of [...bad.entries()].sort((a,b)=>a[0]-b[0])) console.log(' BAD v'+v,'n',e.n,'injected',e.sample.slice(0,4).join(','),'snapshotChars',e.snapChars.join('/'));
db.close();
