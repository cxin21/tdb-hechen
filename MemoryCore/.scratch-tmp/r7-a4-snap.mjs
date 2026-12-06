
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const T='team-2k12lgb650', U='usr-2m7b1144d9', A='agt-2m7buribzz';
const files=['D:/TDB/data/logs/persona-injection.jsonl','D:/TDB/data/logs/persona-injection.jsonl.1'].filter(f=>{try{return fs.statSync(f).isFile()}catch{return false}});
const rows=[];
for(const f of files) for(const line of fs.readFileSync(f,'utf8').split('\n')){
  if(!line.trim())continue; let p; try{p=JSON.parse(line)}catch{continue}
  rows.push(p);
}
const ident=T+'/'+U+'/'+A;
const sr=rows.filter(r=>r.event==='section-read'&&r.identity===ident);
console.log('tenant section-read rows',sr.length,'sections',JSON.stringify([...new Set(sr.map(r=>r.section))]));
// snapshot index: version -> payload
const db=new DatabaseSync('D:/TDB/data/vectors.db',{readOnly:true});
const snaps=db.prepare('SELECT version, ts, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=?').all(T,U,A);
const byVer=new Map();
for(const s of snaps){ const p=JSON.parse(s.payload_json); byVer.set(s.version,{p, ts:s.ts}); }
let compared=0,equal=0,ne=0,missing=0,sectionMissing=0; const examples=[];
for(const r of sr){
  const s=byVer.get(r.version); if(!s){missing++;continue;}
  const sec=s.p[r.section];
  if(sec===undefined||typeof sec.text!=='string'){sectionMissing++;continue;}
  const len=[...sec.text].length;
  compared++;
  if(len===r.chars)equal++; else {ne++; if(examples.length<3)examples.push({version:r.version,section:r.section,logChars:r.chars,snapChars:len,ts:r.ts});}
}
console.log(JSON.stringify({snapshotRows:snaps.length,versions:byVer.size,sectionReadRows:sr.length,compared,equal,notEqual:ne,noSnapshotForVersion:missing,sectionMissing,examples},null,1));
// session cardHash distinctness
const bySess=new Map();
for(const r of rows){ if(!r.sessionId||!r.cardHash)continue; const e=bySess.get(r.sessionId)||{hs:new Set(),ts:[]}; e.hs.add(r.cardHash); e.ts.push(Date.parse(r.ts)); bySess.set(r.sessionId,e);}
const hist={};
for(const [,e] of bySess){ const k=e.hs.size; hist[k]=(hist[k]||0)+1; }
console.log('sessions with cardHash',bySess.size,'distinct histogram',JSON.stringify(hist));
