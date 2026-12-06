
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const T='team-2k12lgb650', U='usr-2m7b1144d9', A='agt-2m7buribzz';
const s=(await (await fetch('http://127.0.0.1:8420/v3/soul/injection/stats?team='+T+'&user='+U+'&agent='+A+'&hours=168')).json()).data;
const fromMs=Date.parse(s.window.from), toMs=Date.parse(s.window.to);

// ---------- recall journal ----------
const stem='recall-journal-'+T+'-'+A;
const jf=['D:/TDB/data/logs/recall/'+stem+'.jsonl','D:/TDB/data/logs/recall/'+stem+'.1.jsonl'].filter(f=>fs.existsSync(f));
let rows=0, usageRows=0, testRows=0; let recTurnNum=0, recRows=0;
const injBySess=new Map(), recBySess=new Map();
let volRows=0, volPersona=0;
for(const f of jf) for(const line of fs.readFileSync(f,'utf8').split('\n')){
  if(!line.trim())continue; let p; try{p=JSON.parse(line)}catch{continue}
  const ts=Date.parse(p.ts); if(!Number.isFinite(ts)||ts<fromMs||ts>toMs)continue;
  if(p.kind==='injection'){
    if(p.usage!==undefined&&p.card===undefined&&p.volatile===undefined&&p.failReason===undefined){usageRows++;continue;}
    rows++;
    if(p.volatile!==undefined){volRows++; if(typeof p.volatile.personaChars==='number')volPersona++;}
    if(p.sessionKey!==undefined){const a=injBySess.get(p.sessionKey);a?a.push(p):injBySess.set(p.sessionKey,[p]);}
  } else { recRows++; if(typeof p.turn==='number')recTurnNum++; if(p.sessionKey!==undefined){const a=recBySess.get(p.sessionKey);a?a.push(p):recBySess.set(p.sessionKey,[p]);} }
}
let pairMatched=0; for(const k of recBySess.keys()) if(injBySess.has(k)) pairMatched++;

// ---------- plugin log ----------
let sectionRead=0, cardBound=0, cardBoundFailed=0, noIdentityRows=0, excludedTestRows=0;
let sectionCardHashCount=0; const sectBySess=new Map();
for(const line of fs.readFileSync('D:/TDB/data/logs/persona-injection.jsonl','utf8').split('\n')){
  if(!line.trim())continue; let p; try{p=JSON.parse(line)}catch{continue}
  const ts=Date.parse(p.ts); if(!Number.isFinite(ts)||ts<fromMs)continue;
  const id=typeof p.identity==='string'?p.identity:'';
  const parts=id===''?[]:id.split('/');
  const isTest = parts.some(x=>/^(test|r7probe|r7x|t$|probe)/.test(x));
  const ev=p.event;
  const counted = ev==='section-read'||ev==='card-bound'||ev==='card-bound-failed';
  if(parts.length<3||parts.slice(0,3).some(x=>x==='')){ noIdentityRows++; continue; }
  if(parts[0]!==T) continue;
  if(parts[2]!==A) continue;
  if(parts[1]!==U) continue;
  if(ev==='section-read'){sectionRead++; if(typeof p.cardHash==='string'&&p.cardHash!==''){sectionCardHashCount++; const b=sectBySess.get(p.sessionId)||new Set(); b.add(p.cardHash); sectBySess.set(p.sessionId,b);}}
  else if(ev==='card-bound'){ if((p.chars||0)>0) cardBound++; }
  else if(ev==='card-bound-failed') cardBoundFailed++;
}

// ---------- ledger ----------
const hashes=new Set(); let ledgerRows=0, firstTs=null; const sigs=new Set();
for(const line of fs.readFileSync('D:/TDB/data/logs/soul-card-renders.jsonl','utf8').split('\n')){
  if(!line.trim())continue; let p; try{p=JSON.parse(line)}catch{continue}
  if(typeof p.textHash!=='string'||!/^[0-9a-f]{64}$/u.test(p.textHash))continue;
  const at=Date.parse(p.ts); if(!Number.isFinite(at)||at<fromMs)continue;
  if(p.teamId!==undefined&&p.teamId!==T)continue;
  if(p.agentId!==undefined&&p.agentId!==A)continue;
  if(p.userId!==undefined&&p.userId!==U)continue;
  ledgerRows++; hashes.add(p.textHash); if(firstTs===null||at<firstTs)firstTs=at;
  if(Array.isArray(p.signatures))for(const g of p.signatures){if(typeof g!=='string')continue;const t=g.trim();if(t.length<2||t.length>12)continue;sigs.add(t);}
}
let textHashMatched=0; const proofSessions=new Set();
for(const [sid,hs] of sectBySess) for(const h of hs){ if(hashes.has(h)){textHashMatched++;proofSessions.add(sid);} }

// ---------- card rows (for sectionReadCount) ----------
let cardRowsWithHash=0;
for(const f of jf) for(const line of fs.readFileSync(f,'utf8').split('\n')){
  if(!line.trim())continue; let p; try{p=JSON.parse(line)}catch{continue}
  const ts=Date.parse(p.ts); if(!Number.isFinite(ts)||ts<fromMs||ts>toMs)continue;
  if(p.kind==='injection'&&p.card!==undefined&&p.card.hash!=='')cardRowsWithHash++;
}

const cmp=(name,prod,mine)=>console.log((prod===mine?'OK  ':'DIFF')+'  '+name.padEnd(26)+' prod='+JSON.stringify(prod)+' mine='+JSON.stringify(mine));
console.log('window',s.window.from,'->',s.window.to);
cmp('rows',s.rows,rows);
cmp('usage.rows',s.usage.rows,usageRows);
cmp('pairs.matched',s.pairs.matched,pairMatched);
cmp('proof.sectionReadCount',s.proof.sectionReadCount,cardRowsWithHash);
cmp('plugin.sectionRead',s.plugin.sectionRead,sectionRead);
cmp('plugin.cardBound',s.plugin.cardBound,cardBound);
cmp('plugin.cardBoundFailed',s.plugin.cardBoundFailed,cardBoundFailed);
cmp('plugin.noIdentityRows',s.plugin.noIdentityRows,noIdentityRows);
cmp('plugin.excludedTest',s.plugin.excludedTestRows,excludedTestRows);
cmp('proof.sectionCardHashCount',s.proof.sectionCardHashCount,sectionCardHashCount);
cmp('proof.textHashMatched',s.proof.textHashMatched,textHashMatched);
cmp('proof.renders.matched',s.proof.renders.matched,textHashMatched);
cmp('proof.sessionsWithProof',s.proof.sessionsWithProof,proofSessions.size);
cmp('proof.renders.rows',s.proof.renders.rows,ledgerRows);
cmp('proof.renders.hashes',s.proof.renders.hashes,hashes.size);
cmp('pairs.charsVerified',s.pairs.charsVerified,0);
console.log('sanity: volRows='+volRows+' volPersona='+volPersona+' recTurnNum='+recTurnNum+' recRows='+recRows+' pairStrategy='+s.pairStrategy);
