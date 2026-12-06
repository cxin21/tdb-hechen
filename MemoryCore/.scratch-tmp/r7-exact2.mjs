
import fs from 'node:fs';
import http from 'node:http';
const URL='http://127.0.0.1:8420/v3/soul/injection/stats?team=team-2k12lgb650&user=usr-2m7b1144d9&agent=agt-2m7buribzz&hours=168';
const body=await new Promise((res,rej)=>{http.get(URL,r=>{let b='';r.on('data',d=>b+=d);r.on('end',()=>res(b))}).on('error',rej)});
const d=JSON.parse(body).data;
const FROM=Date.parse(d.window.from), TO=Date.parse(d.window.to);
const TEAM='team-2k12lgb650',USER='usr-2m7b1144d9',AGENT='agt-2m7buribzz';
const base='D:/TDB/data/logs/recall/recall-journal-'+TEAM+'-'+AGENT;
const rd=p=>{try{return fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean)}catch{return[]}};
const jr=[...rd(base+'.jsonl'),...rd(base+'.1.jsonl')];
const TEST=/^(?:test-)|(?:-test$)|(?:-key$)/;
const inW=ts=>{const t=Date.parse(ts);return Number.isFinite(t)&&t>=FROM&&t<=TO};
const keep=r=>inW(r.ts)&&(r.teamId===undefined||r.teamId===TEAM)&&(r.agentId===undefined||r.agentId===AGENT)&&(r.userId===undefined||r.userId===USER)&&!(TEST.test(r.teamId||'')||TEST.test(r.userId||'')||TEST.test(r.agentId||''));
const rows=jr.filter(keep);
const injAll=rows.filter(r=>r.kind==='injection');
const isUsage=r=>r.usage!==undefined&&r.card===undefined&&r.volatile===undefined&&r.failReason===undefined;
const inj=injAll.filter(r=>!isUsage(r));
const recall=rows.filter(r=>r.kind!=='injection');
const injS=new Set(inj.map(r=>r.sessionKey).filter(Boolean));
const recS=new Set(recall.map(r=>r.sessionKey).filter(Boolean));
let matched=0;for(const sk of recS)if(injS.has(sk))matched++;
const vol=inj.filter(r=>r.volatile);
const pcr=vol.filter(r=>typeof r.volatile.personaChars==='number');
// chars pair check
let verifiedPairs=0;
const rcTurnChars=new Map();
for(const r of recall){if(typeof r.soul?.turnChars==='number'){rcTurnChars.set(r.sessionKey+'#'+(r.turn??'x'),r.soul.turnChars)}}
console.log(JSON.stringify({
 prod:{rows:d.rows,matched:d.pairs.matched,charsVerified:d.pairs.charsVerified,charsUnverified:d.pairs.charsUnverified,strategy:d.pairStrategy,excludedTest:d.excluded.testRows},
 mine:{rows:inj.length,matched,volatileRows:vol.length,personaCharsRows:pcr.length,cardRows:inj.filter(r=>r.card&&r.card.hash).length,recallRows:recall.length,injAll:injAll.length,usageOnly:injAll.filter(isUsage).length}
},null,1));
