import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const rows=db.prepare("SELECT version,ts,payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY id").all(...T);
const byDay={}; let total=0;
for(const r of rows){ let p; try{p=JSON.parse(r.payload_json)}catch{continue}; if(!p||p.kind!=='persona-card')continue; total++;
  const titles=(p.blocks||[]).map(b=>b.title);
  const d=r.ts.slice(0,10); byDay[d]=byDay[d]||{n:0,boundary:0,titles:new Set()}; byDay[d].n++; if(titles.includes('边界'))byDay[d].boundary++; byDay[d].titles.add(titles.join(','));
}
console.log('TOTAL',total);
for(const [d,v] of Object.entries(byDay)) console.log(d,'n='+v.n,'boundary='+v.boundary,'patterns='+[...v.titles].slice(0,3).join(' || '));
db.close();
