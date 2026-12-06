
import fs from 'node:fs';
import http from 'node:http';
const URL='http://127.0.0.1:8420/v3/soul/injection/stats?team=team-2k12lgb650&user=usr-2m7b1144d9&agent=agt-2m7buribzz&hours=168';
const body=await new Promise((res,rej)=>{http.get(URL,r=>{let b='';r.on('data',d=>b+=d);r.on('end',()=>res(b))}).on('error',rej)});
const d=JSON.parse(body).data;
const FROM=Date.parse(d.window.from), TO=Date.parse(d.window.to);
const TEAM='team-2k12lgb650',USER='usr-2m7b1144d9',AGENT='agt-2m7buribzz',ident=TEAM+'/'+USER+'/'+AGENT;
const rd=p=>{try{return fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean)}catch{return[]}};
const inW=ts=>{const t=Date.parse(ts);return Number.isFinite(t)&&t>=FROM&&t<=TO};
const pl=[...rd('D:/TDB/data/logs/persona-injection.jsonl'),...rd('D:/TDB/data/logs/persona-injection.jsonl.1'),...rd('D:/TDB/data/logs/persona-injection.jsonl.2')];
const win=pl.filter(e=>inW(e.ts));
const rows=win.filter(e=>e.identity===ident);
const noIdentity=win.filter(e=>typeof e.identity!=='string'||e.identity==='').length;
const sr=rows.filter(e=>e.event==='section-read');
const cardRows=sr.filter(e=>e.cardHash);
const hbs=new Map();for(const e of cardRows){const s=hbs.get(e.sessionId)||new Set();s.add(e.cardHash);hbs.set(e.sessionId,s)}
let shc=0;for(const v of hbs.values())shc+=v.size;
const ledger=rd('D:/TDB/data/logs/soul-card-renders.jsonl');
const lr=ledger.filter(e=>inW(e.ts)&&(e.team===TEAM||e.teamId===TEAM));
const hashes=new Set(lr.map(e=>e.hash||e.textHash));
let thm=0;const ps=new Set();
for(const [sid,hs] of hbs)for(const h of hs){if(!hashes.has(h))continue;thm++;ps.add(sid)}
console.log(JSON.stringify({
 prod:{sectionRead:d.plugin.sectionRead,cardBound:d.plugin.cardBound,cardBoundFailed:d.plugin.cardBoundFailed,noIdentityRows:d.noIdentityRows,sectionCardHashCount:d.proof.sectionCardHashCount,sectionReadCount:d.proof.sectionReadCount,textHashMatched:d.proof.textHashMatched,sessionsWithProof:d.proof.sessionsWithProof,rendersRows:d.proof.renders.rows,rendersHashes:d.proof.renders.hashes,rendersMatched:d.proof.renders.matched},
 mine:{sectionRead:sr.length,cardBound:rows.filter(e=>e.event==='card-bound').length,cardBoundFailed:rows.filter(e=>e.event==='card-bound-failed').length,noIdentityRows:noIdentity,sectionCardHashCount:shc,sectionReadCount:cardRows.length,textHashMatched:thm,sessionsWithProof:ps.size,rendersRows:lr.length,rendersHashes:hashes.size}
},null,1));
