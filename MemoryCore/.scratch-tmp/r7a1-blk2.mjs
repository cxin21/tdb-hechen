import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const rows=db.prepare("SELECT ts,payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY id").all(...T);
const seq=[];
for(const r of rows){ let p; try{p=JSON.parse(r.payload_json)}catch{continue}; if(!p||p.kind!=='persona-card')continue;
  const map={}; for(const b of (p.blocks||[])) map[b.title]=String(b.text??b.body??b.lines??'').trim();
  seq.push({ts:r.ts,sec:map}); }
console.log('SAMPLE_BLOCK_KEYS', JSON.stringify(Object.keys(JSON.parse(rows[rows.length-1].payload_json).blocks[0])));
console.log('SAMPLE_BLOCK', JSON.stringify(JSON.parse(rows[rows.length-1].payload_json).blocks[0]).slice(0,300));
const titles=['第一眼','生活','性格','说话','我们','现在','记得','边界','最近的变化'];
for(const t of titles){
  let ch=0,novel=0,rep=0,aba=0; const seen=new Set(); let prev=null,prev2=null;
  for(const s of seq){ const cur=s.sec[t]??'';
    if(prev===null){seen.add(cur);prev=cur;prev2=null;continue;}
    if(cur!==prev){ ch++; if(!seen.has(cur))novel++; else rep++; if(prev2!==null&&cur===prev2)aba++; seen.add(cur); }
    prev2=prev; prev=cur; }
  console.log(t,'len',seq[seq.length-1].sec[t]?.length,'changes',ch,'novel',novel,'repeat',rep,'ABA',aba,'distinct',seen.size);
}
db.close();
