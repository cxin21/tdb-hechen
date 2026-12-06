
import fs from 'node:fs';
const FROM=Date.parse('2026-11-13T14:54:55.662Z'), TO=Date.parse('2026-11-20T14:54:55.662Z');
const TEAM='team-2k12lgb650',USER='usr-2m7b1144d9',AGENT='agt-2m7buribzz';
const ident=TEAM+'/'+USER+'/'+AGENT;
const rd=p=>{try{return fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean)}catch{return[]}};
const inWin=ts=>{const t=Date.parse(ts);return Number.isFinite(t)&&t>=FROM&&t<=TO};
const plog=[...rd('D:/TDB/data/logs/persona-injection.jsonl'),...rd('D:/TDB/data/logs/persona-injection.jsonl.1')];
const win=plog.filter(e=>inWin(e.ts));
const rows=win.filter(e=>e.identity===ident);
const cardRows=rows.filter(e=>e.event==='section-read'&&e.cardHash);
const hashBySession=new Map();
for(const e of cardRows){const s=hashBySession.get(e.sessionId)||new Set();s.add(e.cardHash);hashBySession.set(e.sessionId,s)}
let shc=0;for(const s of hashBySession.values())shc+=s.size;
const ledger=rd('D:/TDB/data/logs/soul-card-renders.jsonl');
const lrows=ledger.filter(e=>inWin(e.ts)&&(e.team===TEAM||e.teamId===TEAM));
const hashes=new Set(lrows.map(e=>e.hash||e.textHash));
let matched=0;const ps=new Set();
for(const [sid,hs] of hashBySession)for(const h of hs){if(!hashes.has(h))continue;matched++;ps.add(sid)}
console.log(JSON.stringify({rows:rows.length,sectionRead:rows.filter(e=>e.event==='section-read').length,
 cardBound:rows.filter(e=>e.event==='card-bound').length,
 cardBoundFailed:rows.filter(e=>e.event==='card-bound-failed').length,
 noIdentityRows:win.filter(e=>typeof e.identity!=='string'||e.identity==='').length,
 mySectionHashSum:shc,mySessions:hashBySession.size,
 ledgerRows:lrows.length,ledgerHashes:hashes.size,textHashMatched:matched,sessionsWithProof:ps.size},null,1));
