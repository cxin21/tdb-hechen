
import fs from 'node:fs';
import http from 'node:http';
const URL='http://127.0.0.1:8420/v3/soul/injection/stats?team=team-2k12lgb650&user=usr-2m7b1144d9&agent=agt-2m7buribzz&hours=168';
const body=await new Promise((res,rej)=>{http.get(URL,r=>{let b='';r.on('data',d=>b+=d);r.on('end',()=>res(b))}).on('error',rej)});
const d=JSON.parse(body).data;
const FROM=Date.parse(d.window.from), TO=Date.parse(d.window.to);
const TEAM='team-2k12lgb650',USER='usr-2m7b1144d9',AGENT='agt-2m7buribzz';
const rd=p=>{try{return fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean)}catch{return[]}};
const TEST=/^(?:test-)|(?:-test$)|(?:-key$)/;
const inW=ts=>{const t=Date.parse(ts);return Number.isFinite(t)&&t>=FROM&&t<=TO};
const jr=rd('D:/TDB/data/logs/recall/recall-journal-'+TEAM+'-'+AGENT+'.jsonl');
const keep=r=>inW(r.ts)&&(r.teamId===undefined||r.teamId===TEAM)&&(r.agentId===undefined||r.agentId===AGENT)&&(r.userId===undefined||r.userId===USER)&&!(TEST.test(r.teamId||'')||TEST.test(r.userId||'')||TEST.test(r.agentId||''));
const rows=jr.filter(keep);
const injAll=rows.filter(r=>r.kind==='injection');
const isUsage=r=>r.usage!==undefined&&r.card===undefined&&r.volatile===undefined&&r.failReason===undefined;
const inj=injAll.filter(r=>!isUsage(r));
const recall=rows.filter(r=>r.kind!=='injection');
const injS=new Set(inj.map(r=>r.sessionKey).filter(Boolean));
let matched=0;for(const sk of new Set(recall.map(r=>r.sessionKey).filter(Boolean)))if(injS.has(sk))matched++;
const vol=inj.filter(r=>r.volatile);
console.log(JSON.stringify({
 prod:{rows:d.rows,matched:d.pairs.matched,strategy:d.pairStrategy,charsVerified:d.pairs.charsVerified,charsUnverified:d.pairs.charsUnverified,sectionRead:d.plugin.sectionRead,cardBound:d.plugin.cardBound,cardBoundFailed:d.plugin.cardBoundFailed,noIdentityRows:d.noIdentityRows,sectionCardHashCount:d.proof.sectionCardHashCount,sectionReadCount:d.proof.sectionReadCount,textHashMatched:d.proof.textHashMatched,ledgerRows:d.proof.renders.rows,hashes:d.proof.renders.hashes,sessionsWithProof:d.proof.sessionsWithProof},
 mine:{rows:inj.length,matched,volatileRows:vol.length,personaCharsRows:vol.filter(r=>typeof r.volatile.personaChars==='number').length,cardRows:inj.filter(r=>r.card&&r.card.hash).length,recallRows:recall.length},
 window:d.window},null,1));
