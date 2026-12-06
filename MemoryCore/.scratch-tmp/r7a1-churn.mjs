import { DatabaseSync } from 'node:sqlite';
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const T=['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
const rows=db.prepare("SELECT id, ts, version, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY id").all(...T);
const seq=[];
for(const r of rows){ let p=null; try{p=JSON.parse(r.payload_json)}catch{continue} if(!p||!p.kind)continue;
  const blocks=(p.blocks||[]).map(b=>({t:b.title,chars:b.chars||0}));
  seq.push({id:r.id,ts:r.ts,v:r.version,text:p.text||'',blocks:blocks.map(b=>b.t+':'+b.chars).join('|'),now:(p.blocks||[]).find(b=>b.title==='现在')?.chars||0});
}
let moodOnly=0, otherOnly=0; const nowTexts=new Map();
let prev=null;
for(const s of seq){
  const nowBlock = (s.text.match(/## 现在[\s\S]*?(?=\n## |$)/)||[''])[0];
  nowTexts.set(nowBlock,(nowTexts.get(nowBlock)||0)+1);
  if(prev){ const structuralSame = prev.blocks===s.blocks && prev.text.replace(nowBlock,'')===s.text.replace(prev.nowText||'', '') ; }
  prev={...s, nowText:s.text};
  s.nowText=nowBlock;
}
// proper: compare blocks signature excluding 现在
let churnMoodOnly=0, churnOther=0, churnBoth=0;
for(let i=1;i<seq.length;i++){
  const a=seq[i-1],b=seq[i];
  const sig=x=>x.blocks.split('|').filter(k=>!k.startsWith('现在')).join('|');
  const sameOther = sig(a)===sig(b);
  const sameNow = a.nowText===b.nowText;
  if(sameOther && !sameNow) churnMoodOnly++;
  else if(!sameOther && sameNow) churnOther++;
  else if(!sameOther && !sameNow) churnBoth++;
}
console.log(JSON.stringify({snapshots:seq.length,churnMoodOnly,churnOther,churnBoth,distinctNowTexts:nowTexts.size,
  topNow:[...nowTexts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,6).map(([k,v])=>({n:v,t:k.replace(/\n/g,' ').slice(0,60)}))},null,1));
// m_ evidence layers
const pr=db.prepare("SELECT item_id, layer, evidence_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?").all(...T);
const mByLayer=new Map(); const samples=[];
for(const x of pr){ let ev=[]; try{ev=JSON.parse(x.evidence_json||'[]')}catch{continue}
  for(const e of ev){ const id=typeof e==='string'?e:(e&&(e.episodeId||e.eventId||e.id)); if(id&&id.startsWith('m_')){ mByLayer.set(x.layer,(mByLayer.get(x.layer)||0)+1); if(samples.length<5)samples.push(x.item_id+' :: '+id);} } }
console.log('M_BY_LAYER',JSON.stringify([...mByLayer.entries()]),JSON.stringify(samples));
// stale active rows currently renderable
const stale=db.prepare(`SELECT layer, state, COUNT(*) n, MIN(last_evidence_at) oldest, MAX(last_evidence_at) newest FROM soul_persona
  WHERE team_id=? AND user_id=? AND agent_id=? AND state IN ('active','degraded') AND (valid_to IS NULL OR trim(valid_to)='')
  GROUP BY layer,state`).all(...T);
console.log('RENDERABLE_BY_LAYER',JSON.stringify(stale));
const oldRows=db.prepare(`SELECT layer, item_id, last_evidence_at, weight, substr(text,1,40) t FROM soul_persona
  WHERE team_id=? AND user_id=? AND agent_id=? AND state='active' AND (valid_to IS NULL OR trim(valid_to)='')
  AND last_evidence_at < '2026-11-13' ORDER BY last_evidence_at`).all(...T);
console.log('ACTIVE_OLDER_THAN_11_13',JSON.stringify(oldRows));
db.close();
