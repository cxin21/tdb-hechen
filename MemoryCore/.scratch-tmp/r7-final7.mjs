
import fs from 'node:fs';
const FROM=Date.parse('2026-11-13T14:54:55.662Z'), TO=Date.parse('2026-11-20T14:54:55.662Z');
const TEAM='team-2k12lgb650',USER='usr-2m7b1144d9',AGENT='agt-2m7buribzz';
const rd=p=>{try{return fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean)}catch{return[]}};
const inWin=ts=>{const t=Date.parse(ts);return Number.isFinite(t)&&t>=FROM&&t<=TO};
const jr=[...rd('D:/TDB/data/logs/recall/recall-journal-'+TEAM+'-'+AGENT+'.jsonl'),...rd('D:/TDB/data/logs/recall/recall-journal-'+TEAM+'-'+AGENT+'.jsonl.1')];
const rows=jr.filter(r=>inWin(r.ts)&&(r.teamId===undefined||r.teamId===TEAM)&&(r.agentId===undefined||r.agentId===AGENT)&&(r.userId===undefined||r.userId===USER));
const inj=rows.filter(r=>r.kind==='injection');
const recall=rows.filter(r=>r.kind!=='injection');
const injS=new Set(inj.map(r=>r.sessionKey).filter(Boolean));
const recS=new Set(recall.map(r=>r.sessionKey).filter(Boolean));
let inter=0;for(const s of injS)if(recS.has(s))inter++;
const recallHasTurn=recall.filter(r=>typeof r.turn==='number').length;
const recallHasSoulTurn=recall.filter(r=>r.soul&&typeof r.soul.turnChars==='number').length;
const injVol=inj.filter(r=>r.volatile);
const injTurn=inj.filter(r=>typeof r.turn==='number');
console.log(JSON.stringify({injSessions:injS.size,recallSessions:recS.size,intersection:inter,
 recallRowsWithTopTurn:recallHasTurn,recallRowsWithSoulTurnChars:recallHasSoulTurn,
 injVolatileRows:injVol.length,injWithTurn:injTurn.length,
 injVolatileAndTurn:injVol.filter(r=>typeof r.turn==='number').length},null,1));
