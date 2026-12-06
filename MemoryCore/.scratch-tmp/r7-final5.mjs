
import fs from 'node:fs';
const FROM=Date.parse('2026-11-13T14:54:55.662Z'), TO=Date.parse('2026-11-20T14:54:55.662Z');
const TEAM='team-2k12lgb650',USER='usr-2m7b1144d9',AGENT='agt-2m7buribzz';
const ident=TEAM+'/'+USER+'/'+AGENT;
const rd=p=>{try{return fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean)}catch{return[]}};
const inWin=ts=>{const t=Date.parse(ts);return Number.isFinite(t)&&t>=FROM&&t<=TO};
const jr=[...rd('D:/TDB/data/logs/recall/recall-journal-'+TEAM+'-'+AGENT+'.jsonl'),...rd('D:/TDB/data/logs/recall/recall-journal-'+TEAM+'-'+AGENT+'.jsonl.1')];
const inWinJ=jr.filter(r=>inWin(r.ts)&&(r.teamId===undefined||r.teamId===TEAM)&&(r.agentId===undefined||r.agentId===AGENT)&&(r.userId===undefined||r.userId===USER));
const inj=inWinJ.filter(r=>r.kind==='injection');
const recall=inWinJ.filter(r=>r.kind!=='injection');
const vol=inj.filter(r=>r.volatile!==undefined);
const pc=vol.filter(r=>typeof r.volatile.personaChars==='number');
const tch=recall.filter(r=>typeof r.turnChars==='number');
const injTurn=inj.filter(r=>typeof r.turn==='number');
// pairs by turn
const map=new Map();
for(const r of recall){if(typeof r.turn==='number'&&typeof r.turnChars==='number')map.set(r.turn,r.turnChars)}
let verified=0,mismatch=0,unver=0;
for(const r of inj){const p=r.volatile&&r.volatile.personaChars;if(typeof p!=='number'||typeof r.turn!=='number')continue;const c=map.get(r.turn);if(c===undefined)continue;verified++;if(c!==p)mismatch++}
if(verified===0&&map.size>0&&vol.length>0)unver=1;
console.log(JSON.stringify({injections:inj.length,recallRows:recall.length,volatileRows:vol.length,personaCharsRows:pc.length,
 recallTurnCharsRows:tch.length,injTurnRows:injTurn.length,
 myCharsVerifiedSessions:verified>0?1:0,myUnverifiedSessions:unver,
 cardRows:inj.filter(r=>r.card!==undefined&&r.card.hash!=='').length,
 samplePersonaChars:pc.slice(-1).map(r=>({ts:r.ts,turn:r.turn,personaChars:r.volatile.personaChars,recallSameTurn:map.get(r.turn)}))},null,1));
