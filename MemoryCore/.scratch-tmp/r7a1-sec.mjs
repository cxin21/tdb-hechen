import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const TITLES=['第一眼','生活','性格','说话','我们','现在','记得','边界','最近的变化'];
function parse(text){ const lines=(text||'').split('\n'); const out={}; let cur=null;
  for(const ln of lines){ const t=ln.trim(); if(TITLES.includes(t)){cur=t;out[t]=[];continue;} if(cur)out[cur].push(ln); }
  const o={}; for(const k of Object.keys(out))o[k]=out[k].join('\n').trim(); return o; }
const rows=db.prepare("SELECT id,ts,version,payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY id").all(...T);
const seq=[]; for(const r of rows){ let p; try{p=JSON.parse(r.payload_json)}catch{continue}; if(!p||p.kind!=='persona-card')continue; seq.push({v:r.version,ts:r.ts,sec:parse(p.text)}); }
const pairTally={}; let onlyNow=0, onlyOneOther=0, multi=0;
const blockChange={};
for(let i=1;i<seq.length;i++){
  const a=seq[i-1].sec,b=seq[i].sec; const keys=new Set([...Object.keys(a),...Object.keys(b)]);
  const diff=[...keys].filter(k=>a[k]!==b[k]);
  for(const k of diff) blockChange[k]=(blockChange[k]||0)+1;
  if(diff.length===0){pairTally.same=(pairTally.same||0)+1; continue;}
  if(diff.length===1&&diff[0]==='现在')onlyNow++;
  else if(diff.length===1)onlyOneOther++;
  else multi++;
  pairTally[diff.sort().join('+')]=(pairTally[diff.sort().join('+')]||0)+1;
}
console.log('N',seq.length,'onlyNow',onlyNow,'onlyOneOther',onlyOneOther,'multi',multi,'same',pairTally.same||0);
console.log('BLOCK_CHANGE',JSON.stringify(blockChange));
console.log('TOP_COMBOS',JSON.stringify(Object.entries(pairTally).filter(([k])=>k!=='same').sort((a,b)=>b[1]-a[1]).slice(0,8)));
// 现在-only transitions: how many and are they within same 6h?
db.close();
// session timeline
const lines=fs.readFileSync('D:/TDB/data/logs/persona-injection.jsonl','utf8').split('\n').filter(Boolean);
const ev=[]; for(const l of lines){try{ev.push(JSON.parse(l))}catch{}}
const S='session-9b404d96-6838-4a0a-ad61-89008e6f18e5';
const mine=ev.filter(e=>e.sessionId===S);
const boundAt=mine.filter(e=>e.event==='card-bound').map(e=>e.ts)[0];
const after=mine.filter(e=>e.event==='section-read'&&boundAt&&e.ts>boundAt);
console.log('BOUND_AT',boundAt,'READS_AFTER',after.length,'AFTER_OK',after.filter(e=>(e.chars||0)>0).length,'AFTER_NC',after.filter(e=>e.reason==='no-card').length);
console.log('OK_READS',JSON.stringify(mine.filter(e=>e.event==='section-read'&&(e.chars||0)>0).map(e=>({ts:e.ts,chars:e.chars,ver:e.version,hash:(e.hash||'').slice(0,8)}))));
console.log('BIND_PROBE',JSON.stringify(mine.filter(e=>e.event==='bind-probe').map(e=>({ts:e.ts,reason:e.reason}))));
console.log('CLEARED',JSON.stringify(mine.filter(e=>e.event==='card-cleared').map(e=>({ts:e.ts,reason:e.reason}))));
console.log('LAST_READS',JSON.stringify(after.slice(-3).map(e=>({ts:e.ts,reason:e.reason,boundCount:e.boundCount,known:e.knownSessions}))));
