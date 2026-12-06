import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const TITLES=['第一眼','生活','性格','说话','我们','现在','记得','边界','最近的变化'];
function parse(text){ const lines=(text||'').split('\n').filter(l=>!/^<!-- persona-card/.test(l.trim())); const out={}; let cur=null;
  for(const ln of lines){ const t=ln.trim(); if(TITLES.includes(t)){cur=t;out[t]=[];continue;} if(cur)out[cur].push(ln); }
  const o={}; for(const k of Object.keys(out))o[k]=out[k].join('\n').trim(); return o; }
const rows=db.prepare("SELECT id,version,ts,payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY id").all(...T);
const seq=[]; for(const r of rows){ let p; try{p=JSON.parse(r.payload_json)}catch{continue}; if(!p||p.kind!=='persona-card')continue; seq.push({v:r.version,ts:r.ts,sec:parse(p.text)}); }
for(const blk of TITLES){
  let changes=0,novel=0,repeat=0,aba=0; const seen=new Set(); let prev=null,prev2=null;
  for(const s of seq){ const cur=s.sec[blk]??''; if(prev===null){seen.add(cur);prev=cur;continue;}
    if(cur!==prev){ changes++; const isNovel=!seen.has(cur); if(isNovel)novel++; else repeat++; if(prev2!==null&&cur===prev2)aba++; seen.add(cur); }
    prev2=prev; prev=cur; }
  console.log(blk,'changes',changes,'novel',novel,'repeat',repeat,'ABA',aba,'distinct',seen.size);
}
// 最近的变化 variants
const rec=new Map(); for(const s of seq){const t=s.sec['最近的变化']||''; rec.set(t,(rec.get(t)||0)+1);}
console.log('RECENT_VARIANTS',JSON.stringify([...rec.entries()].sort((a,b)=>b[1]-a[1]).map(([k,v])=>({n:v,len:k.length,head:k.replace(/\n/g,' ').slice(0,90)})),null,1));
const bd=new Map(); for(const s of seq){const t=s.sec['边界']||''; bd.set(t,(bd.get(t)||0)+1);}
console.log('BOUNDARY_VARIANTS',JSON.stringify([...bd.entries()].sort((a,b)=>b[1]-a[1]).map(([k,v])=>({n:v,len:k.length,head:k.replace(/\n/g,' ').slice(0,70)})),null,1));
db.close();
