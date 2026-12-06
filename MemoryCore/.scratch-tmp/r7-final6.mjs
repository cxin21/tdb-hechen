
import fs from 'node:fs';
const FROM=Date.parse('2026-11-13T14:54:55.662Z'), TO=Date.parse('2026-11-20T14:54:55.662Z');
const TEAM='team-2k12lgb650',USER='usr-2m7b1144d9',AGENT='agt-2m7buribzz';
const rd=p=>{try{return fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean)}catch{return[]}};
const inWin=ts=>{const t=Date.parse(ts);return Number.isFinite(t)&&t>=FROM&&t<=TO};
const jr=[...rd('D:/TDB/data/logs/recall/recall-journal-'+TEAM+'-'+AGENT+'.jsonl'),...rd('D:/TDB/data/logs/recall/recall-journal-'+TEAM+'-'+AGENT+'.jsonl.1')];
const rows=jr.filter(r=>inWin(r.ts)&&(r.teamId===undefined||r.teamId===TEAM)&&(r.agentId===undefined||r.agentId===AGENT)&&(r.userId===undefined||r.userId===USER));
const inj=rows.filter(r=>r.kind==='injection');
const recall=rows.filter(r=>r.kind!=='injection');
const vol=inj.filter(r=>r.volatile!==undefined);
const pc=vol.filter(r=>typeof r.volatile.personaChars==='number');
const tch=recall.filter(r=>r.soul&&typeof r.soul.turnChars==='number');
console.log(JSON.stringify({injections:inj.length,recallRows:recall.length,volatileRows:vol.length,personaCharsRows:pc.length,recallTurnCharsRows:tch.length,
 recallTurns:new Set(tch.map(r=>r.turn)).size,
 injTurns:new Set(inj.filter(r=>typeof r.turn==='number').map(r=>r.turn)).size,
 sessionsInj:new Set(inj.map(r=>r.sessionKey)).size,
 sampleRecallTurnChars:tch.slice(-1).map(r=>({turn:r.turn,turnChars:r.soul.turnChars}))},null,1));
