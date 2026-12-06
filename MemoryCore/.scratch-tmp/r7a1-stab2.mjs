import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const TITLES=['第一眼','生活','性格','说话','我们','现在','记得','边界','最近的变化'];
function parse(text){ const lines=(text||'').split('\n').filter(l=>!/^<!-- persona-card/.test(l.trim())); const out={}; let cur=null;
  for(const ln of lines){ const t=ln.trim(); if(TITLES.includes(t)){cur=t;out[t]=[];continue;} if(cur)out[cur].push(ln); }
  const o={}; for(const k of Object.keys(out))o[k]=out[k].join('\n').trim(); return o; }
const rows=db.prepare("SELECT version,payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY id").all(...T);
const seq=[]; for(const r of rows){ let p; try{p=JSON.parse(r.payload_json)}catch{continue}; if(!p||p.kind!=='persona-card')continue; seq.push({v:r.version,sec:parse(p.text)}); }
const distinct={};
for(const s of seq) for(const [k,v] of Object.entries(s.sec)) (distinct[k]=distinct[k]||new Set()).add(v);
const summ={}; for(const k of Object.keys(distinct)) summ[k]={distinct:distinct[k].size};
console.log('DISTINCT_STRIPPED',JSON.stringify(summ));
// line-level stability for character/self blocks
for(const blk of ['性格','边界','我们','记得']){
  const set=distinct[blk]||new Set(); const lines=new Set(); for(const t of set) for(const l of t.split('\n')) if(l.trim()) lines.add(l.trim());
  console.log(blk,'distinctBlockTexts',set.size,'distinctLines',lines.size);
}
// calibration counter trajectory: extract "N 次里成了 M 次"
const traj=[];
for(const s of seq){ const m=/(\d+) 次里成了 (\d+) 次/.exec(s.sec['记得']||''); if(m) traj.push({v:s.v,n:+m[1],ok:+m[2]}); }
console.log('CAL_TRAJ_FIRST',JSON.stringify(traj[0]),'LAST',JSON.stringify(traj[traj.length-1]),'N',traj.length);
const uniqN=[...new Set(traj.map(t=>t.n))]; console.log('DISTINCT_N',uniqN.length,JSON.stringify(uniqN.slice(0,6)),'...',JSON.stringify(uniqN.slice(-3)));
console.log('TAIL',JSON.stringify(traj.slice(-6)));
db.close();
