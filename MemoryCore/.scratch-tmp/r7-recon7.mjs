
import fs from 'node:fs';
import http from 'node:http';
const U='http://127.0.0.1:8420/v3/soul/injection/stats?team=team-2k12lgb650&user=usr-2m7b1144d9&agent=agt-2m7buribzz&hours=168';
const body=await new Promise((res,rej)=>{http.get(U,r=>{let b='';r.on('data',d=>b+=d);r.on('end',()=>res(b))}).on('error',rej)});
const d=JSON.parse(body).data;
const FROM=Date.parse(d.window.from),TO=Date.parse(d.window.to);
const TEAM='team-2k12lgb650',USER='usr-2m7b1144d9',AGENT='agt-2m7buribzz',ident=TEAM+'/'+USER+'/'+AGENT;
const rd=p=>{try{return fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean)}catch{return[]}};
const inW=ts=>{const t=Date.parse(ts);return Number.isFinite(t)&&t>=FROM&&t<=TO};
const pl=[...rd('D:/TDB/data/logs/persona-injection.jsonl'),...rd('D:/TDB/data/logs/persona-injection.jsonl.1'),...rd('D:/TDB/data/logs/persona-injection.jsonl.2')];
const win=pl.filter(e=>inW(e.ts));
const rows=win.filter(e=>e.identity===ident);
const sr=rows.filter(e=>e.event==='section-read');
const cardRows=sr.filter(e=>typeof e.cardHash==='string'&&e.cardHash!=='');
const hbs=new Map();for(const e of cardRows){const s=hbs.get(e.sessionId)||new Set();s.add(e.cardHash);hbs.set(e.sessionId,s)}
const ledger=rd('D:/TDB/data/logs/soul-card-renders.jsonl');
const lr=ledger.filter(e=>inW(e.ts)&&(e.team===TEAM||e.teamId===TEAM));
const hashes=new Set(lr.map(e=>e.hash||e.textHash));
let thm=0;const ps=new Set();
for(const [sid,hs] of hbs)for(const h of hs){if(!hashes.has(h))continue;thm++;ps.add(sid)}
// recall journal injections
const jbase='D:/TDB/data/logs/recall/recall-journal-'+TEAM+'-'+AGENT+'.jsonl';
const jr=[...rd(jbase),...rd(jbase.replace(/\.jsonl$/,'.1.jsonl')),...rd(jbase.replace(/\.jsonl$/,'.2.jsonl'))];
const inj=jr.filter(e=>e.kind==='injection'&&inW(e.ts));
const injCard=inj.filter(e=>e.card!==undefined&&typeof e.card.hash==='string'&&e.card.hash!=='');
const injVol=inj.filter(e=>e.volatile!==undefined);
const injPC=inj.filter(e=>e.volatile&&typeof e.volatile.personaChars==='number');
const recallRows=jr.filter(e=>e.kind!==undefined?false:true);
const recallTurns=recallRows.filter(e=>typeof e.turn==='number').length;
console.log(JSON.stringify({
 prod:{rows:d.rows,pairs:d.pairs,pairStrategy:d.pairStrategy,proof:d.proof,plugin:{sectionRead:d.plugin.sectionRead,cardBound:d.plugin.cardBound,cardBoundFailed:d.plugin.cardBoundFailed,noIdentityRows:d.noIdentityRows}},
 mine:{injRows:inj.length,injWithCard:injCard.length,injWithVolatile:injVol.length,injWithPersonaChars:injPC.length,recallRows:recallRows.length,recallRowsWithTurn:recallTurns,sectionRead:rows.filter(e=>e.event==='section-read').length,sectionReadWithCardHash:cardRows.length,distinctHashes:hashes.size,textHashMatched:thm,sessionsWithProof:ps.size,ledgerRows:lr.length}},
 null,1));
