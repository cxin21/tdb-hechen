
import fs from 'node:fs';
const FROM=Date.parse('2026-11-13T14:54:55.662Z'), TO=Date.parse('2026-11-20T14:54:55.662Z');
const TEAM='team-2k12lgb650',USER='usr-2m7b1144d9',AGENT='agt-2m7buribzz';
const ident=TEAM+'/'+USER+'/'+AGENT;
const rd=p=>{try{return fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean)}catch{return[]}};
const inWin=ts=>{const t=Date.parse(ts);return Number.isFinite(t)&&t>=FROM&&t<=TO};
const plog=[...rd('D:/TDB/data/logs/persona-injection.jsonl'),...rd('D:/TDB/data/logs/persona-injection.jsonl.1')];
const prows=plog.filter(e=>inWin(e.ts));
const sectionRead=prows.filter(e=>e.event==='section-read');
const cardBound=prows.filter(e=>e.event==='card-bound');
const cardBoundFailed=prows.filter(e=>e.event==='card-bound-failed');
const noIdentityRows=prows.filter(e=>typeof e.identity!=='string'||e.identity==='').length;
const hashBySession=new Map();
for(const e of sectionRead){if(!e.sessionId||!e.cardHash)continue;const s=hashBySession.get(e.sessionId)||new Set();s.add(e.cardHash);hashBySession.set(e.sessionId,s)}
let cardHashCount=0;for(const s of hashBySession.values())cardHashCount+=s.size;
const ledger=rd('D:/TDB/data/logs/soul-card-renders.jsonl');
const lrows=ledger.filter(e=>inWin(e.ts)&&(e.team===TEAM||e.teamId===TEAM));
const hashes=new Set(lrows.map(e=>e.hash||e.textHash));
let matched=0;const proofSessions=new Set();
for(const [sid,hs] of hashBySession)for(const h of hs){if(!hashes.has(h))continue;matched++;proofSessions.add(sid)}
const jr=[...rd('D:/TDB/data/logs/recall/recall-journal-'+TEAM+'-'+AGENT+'.jsonl'),...rd('D:/TDB/data/logs/recall/recall-journal-'+TEAM+'-'+AGENT+'.jsonl.1')];
const inj=jr.filter(r=>r&&r.soul&&inWin(r.ts));
const vol=inj.filter(r=>r.soul.injection&&r.soul.injection.volatile);
const pc=vol.filter(r=>typeof r.soul.injection.volatile.personaChars==='number');
console.log(JSON.stringify({
 pluginRows:prows.length, sectionRead:sectionRead.length,cardBound:cardBound.length,cardBoundFailed:cardBoundFailed.length,
 noIdentityRows,sectionCardHashCount:cardHashCount,sessionsWithCardHash:hashBySession.size,
 ledgerRows:lrows.length,ledgerHashes:hashes.size,textHashMatched:matched,sessionsWithProof:proofSessions.size,
 journalInjections:inj.length,volatileRows:vol.length,personaCharsRows:pc.length
},null,1));
