import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const rows=db.prepare("SELECT id,version,ts,payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY id").all(...T);
const seq=[]; for(const r of rows){ let p; try{p=JSON.parse(r.payload_json)}catch{continue}; if(!p||p.kind!=='persona-card')continue; seq.push({v:r.version,ts:r.ts,text:p.text||'',blocks:p.blocks||[]}); }
console.log('FIRST3_TEXTS',JSON.stringify(seq.slice(0,2).map(s=>({v:s.v,titles:(s.blocks||[]).map(b=>b.title),hasBoundary:/边界/.test(s.text),hasRedline:/红线/.test(s.text),len:s.text.length}))));
// boundary presence over time
let withBoundary=0, without=0; const byDay={};
for(const s of seq){ const has=/\n边界\n/.test(s.text); if(has)withBoundary++; else without++; const d=s.ts.slice(0,10); byDay[d]=byDay[d]||{has:0,no:0}; byDay[d][has?'has':'no']++; }
console.log('BOUNDARY_PRESENCE',JSON.stringify({withBoundary,without,byDay}));
// redline presence
let red=0; for(const s of seq) if(/红线/.test(s.text)) red++;
console.log('REDLINE_IN_BODY',red,'of',seq.length);
// first-seen version per distinct line for 性格 (parse by 性格 block)
function blockOf(text,title){ const i=text.indexOf('\n'+title+'\n'); if(i<0) return null; const start=i+title.length+2; const rest=text.slice(start); const next=rest.search(/\n(第一眼|生活|性格|说话|我们|现在|记得|边界|最近的变化)\n/); return (next<0?rest:rest.slice(0,next)).trim(); }
for(const blk of ['性格','我们','边界','说话','生活']){
  const firstSeen=new Map(); let curV=null;
  for(const s of seq){ const b=blockOf(s.text,blk)||''; for(const line of b.split('\n')){ const t=line.trim(); if(!t) continue; if(!firstSeen.has(t)) firstSeen.set(t,s.v); } }
  const vs=[...firstSeen.values()].sort((a,b)=>a-b);
  const buckets={}; for(const v of vs){ const b=Math.floor(v/200)*200; buckets[b]=(buckets[b]||0)+1; }
  console.log('BLOCK',blk,'distinctLines',firstSeen.size,'firstSeenVersionRange',vs[0]+'-'+vs[vs.length-1],'buckets',JSON.stringify(buckets));
}
db.close();
