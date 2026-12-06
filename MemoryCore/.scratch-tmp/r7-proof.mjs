
import fs from 'node:fs';
const TEAM='team-2k12lgb650', USER='usr-2m7b1144d9', AGENT='agt-2m7buribzz';
const res=await fetch('http://127.0.0.1:8420/v3/soul/injection/stats?team='+TEAM+'&user='+USER+'&agent='+AGENT+'&hours=168');
const s=(await res.json()).data;
const fromMs=Date.parse(s.window.from), toMs=Date.parse(s.window.to);
// ---- plugin log: section-read rows with cardHash ----
const plog='D:/TDB/data/logs/persona-injection.jsonl';
const sectBySession=new Map(); let sectWithHash=0, cardRows=0;
for(const line of fs.readFileSync(plog,'utf8').split('\n')){
  if(!line.trim())continue; let p; try{p=JSON.parse(line)}catch{continue}
  const ts=typeof p.ts==='string'?Date.parse(p.ts):NaN; if(!Number.isFinite(ts)||ts<fromMs||ts>toMs)continue;
  if(p.event==='section-read' && typeof p.cardHash==='string' && p.cardHash!=='' ){ sectWithHash++; const b=sectBySession.get(p.sessionId)||new Set(); b.add(p.cardHash); sectBySession.set(p.sessionId,b); }
  if(p.event==='turn-append' && typeof p.hash==='string' && p.hash!=='') cardRows++;
}
// ---- ledger hashes (tenant filtered) ----
const lpath='D:/TDB/data/logs/soul-card-renders.jsonl';
const hashes=new Set(); let lrows=0;
for(const line of fs.readFileSync(lpath,'utf8').split('\n')){
  if(!line.trim())continue; let p; try{p=JSON.parse(line)}catch{continue}
  if(typeof p.textHash!=='string'||!/^[0-9a-f]{64}$/u.test(p.textHash))continue;
  const at=typeof p.ts==='string'?Date.parse(p.ts):NaN; if(!Number.isFinite(at)||at<fromMs)continue;
  if(p.teamId!==undefined&&p.teamId!==TEAM)continue;
  if(p.agentId!==undefined&&p.agentId!==AGENT)continue;
  if(p.userId!==undefined&&p.userId!==USER)continue;
  lrows++; hashes.add(p.textHash);
}
let matched=0; const proofSessions=new Set();
for(const [sid,hs] of sectBySession) for(const h of hs){ if(!hashes.has(h))continue; matched++; proofSessions.add(sid); }
console.log(JSON.stringify({
 prod:{textHashMatched:s.proof.textHashMatched, rendersMatched:s.proof.renders.matched, sectionCardHashCount:s.proof.sectionCardHashCount, sessionsWithProof:s.proof.sessionsWithProof, sectionReadCount:s.proof.sectionReadCount, ledgerRows:s.proof.renders.rows, ledgerHashes:s.proof.renders.hashes, selfMatched:s.proof.selfMatched},
 mine:{textHashMatched:matched, sessionsWithProof:proofSessions.size, sectionCardHashCount:sectWithHash, cardRowsWithHash:cardRows, ledgerRows:lrows, ledgerHashes:hashes.size},
 rowsProd:s.rows, pairsProd:s.pairs, stratProd:s.pairStrategy
},null,1));
