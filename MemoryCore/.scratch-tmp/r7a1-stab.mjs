import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const TITLES=['第一眼','生活','性格','说话','我们','现在','记得','边界','最近的变化'];
function parse(text){ const lines=(text||'').split('\n'); const out={}; let cur=null;
  for(const ln of lines){ const t=ln.trim(); if(TITLES.includes(t)){cur=t;out[t]=[];continue;} if(cur)out[cur].push(ln); }
  const o={}; for(const k of Object.keys(out))o[k]=out[k].join('\n').trim(); return o; }
const rows=db.prepare("SELECT version,payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY id").all(...T);
const seq=[]; for(const r of rows){ let p; try{p=JSON.parse(r.payload_json)}catch{continue}; if(!p||p.kind!=='persona-card')continue; seq.push({v:r.version,sec:parse(p.text)}); }
const distinct={}; const lineSets={};
for(const s of seq){ for(const [k,v] of Object.entries(s.sec)){ (distinct[k]=distinct[k]||new Set()).add(v); } }
const summ={}; for(const k of Object.keys(distinct)) summ[k]={distinctTexts:distinct[k].size,firstChars:[...distinct[k]][0]?.slice(0,50)};
console.log('DISTINCT_PER_BLOCK',JSON.stringify(summ,null,1));
// 记得 distinct full texts (calibration counters?)
const mem=[...distinct['记得']];
console.log('MEM_DISTINCT_COUNT',mem.length);
console.log('MEM_SAMPLES',JSON.stringify(mem.slice(0,3),null,1));
console.log('MEM_LAST',JSON.stringify(mem.slice(-2),null,1));
// 性格 distinct
const ch=[...distinct['性格']];
console.log('CHAR_DISTINCT',ch.length,'UNION_LINES',new Set(ch.flatMap(t=>t.split('\n').filter(Boolean))).size);
// 现在 distinct
console.log('NOW_DISTINCT',[...distinct['现在']].length);
// 最近的变化 distinct + samples
const rec=[...distinct['最近的变化']];
console.log('RECENT_DISTINCT',rec.length,'SAMPLE',JSON.stringify(rec.slice(-2),null,1));
db.close();
