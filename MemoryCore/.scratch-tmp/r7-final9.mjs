
import fs from 'node:fs';
const FROM=Date.parse('2026-11-13T14:56:00.000Z');
const TEAM='team-2k12lgb650',USER='usr-2m7b1144d9',AGENT='agt-2m7buribzz';
const base='D:/TDB/data/logs/recall/recall-journal-'+TEAM+'-'+AGENT;
const rd=p=>{try{return fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean)}catch{return[]}};
const TEST=/^(?:test-)|(?:-test$)|(?:-key$)/;
const rows=rd(base+'.jsonl').filter(r=>Date.parse(r.ts)>=FROM).filter(r=>{
  if(r.teamId!==undefined&&r.teamId!==TEAM)return false;
  if(r.agentId!==undefined&&r.agentId!==AGENT)return false;
  if(r.userId!==undefined&&r.userId!==USER)return false;
  if(TEST.test(r.teamId||'')||TEST.test(r.userId||'')||TEST.test(r.agentId||''))return false;
  return true;});
const injAll=rows.filter(r=>r.kind==='injection');
const isUsage=r=>r.usage!==undefined&&r.card===undefined&&r.volatile===undefined&&r.failReason===undefined;
const inj=injAll.filter(r=>!isUsage(r));
const recall=rows.filter(r=>r.kind!=='injection');
const injS=new Set(inj.map(r=>r.sessionKey).filter(Boolean));
const recS=new Set(recall.map(r=>r.sessionKey).filter(Boolean));
let matched=0;for(const s of recS)if(injS.has(s))matched++;
let sessionsByHash=0,turnOk=0;
for(const s of recS){
  const ir=inj.filter(r=>r.sessionKey===s); if(!ir.length)continue;
  const rt=recall.filter(r=>r.sessionKey===s);
  const ih=ir.filter(r=>r.card&&r.card.hash).map(r=>r.card.hash);
  const rh=rt.map(r=>r.soul&&r.soul.sessionInit&&r.soul.sessionInit.hash).filter(h=>typeof h==='string'&&h!=='');
  if(ih.some(h=>rh.includes(h)))sessionsByHash++;
}
const vol=inj.filter(r=>r.volatile);
const pcr=vol.filter(r=>typeof r.volatile.personaChars==='number');
console.log(JSON.stringify({rows:inj.length,injAll:injAll.length,usageOnly:injAll.filter(isUsage).length,matched,
 mySessionsByHash:sessionsByHash,volatileRows:vol.length,personaCharsRows:pcr.length,
 recallTurnChars:recall.filter(r=>r.soul&&typeof r.soul.turnChars==='number').length}));
