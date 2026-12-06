import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const rows=db.prepare("SELECT id,ts,version,payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY id DESC LIMIT 45").all(...T).reverse();
const TITLES=['第一眼','生活','性格','说话','我们','现在','记得','边界','最近的变化'];
function parse(text){
  const lines=text.split('\n'); const out={}; let cur=null;
  for(const ln of lines){ const t=ln.trim();
    if(TITLES.includes(t)){ cur=t; out[t]=[]; continue; }
    if(cur) out[cur].push(ln);
  }
  const o={}; for(const k of Object.keys(out)) o[k]=out[k].join('\n').trim();
  return o;
}
const seq=rows.map(r=>{const p=JSON.parse(r.payload_json); return {id:r.id,ts:r.ts,v:r.version,sec:parse(p.text||''),len:(p.text||'').length};});
let moodOnly=0, otherOnly=0, both=0, same=0; const detail=[];
for(let i=1;i<seq.length;i++){
  const a=seq[i-1].sec,b=seq[i].sec;
  const keys=new Set([...Object.keys(a),...Object.keys(b)]);
  const diff=[...keys].filter(k=>a[k]!==b[k]);
  if(diff.length===0) same++;
  else if(diff.length===1&&diff[0]==='现在'){moodOnly++; detail.push({from:seq[i-1].v,to:seq[i].v,ts:seq[i].ts,now:b['现在']});}
  else if(diff.length===1) otherOnly++;
  else both++;
}
console.log('WINDOW',seq.length,'same',same,'moodOnly',moodOnly,'otherOnly',otherOnly,'both',both);
console.log('MOOD_ONLY_SAMPLES',JSON.stringify(detail.slice(0,6),null,1));
console.log('NOW_TEXTS',JSON.stringify([...new Set(seq.map(s=>s.sec['现在']))].slice(0,10),null,1));
console.log('LAST5',JSON.stringify(seq.slice(-5).map(s=>({v:s.v,ts:s.ts,len:s.len,now:s.sec['现在'],us:s.sec['我们']?.slice(0,40),mem:s.sec['记得']?.slice(0,30)})),null,1));
db.close();
