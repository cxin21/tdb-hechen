
import fs from 'node:fs';
const FROM=Date.parse('2026-11-13T14:54:55.662Z'), TO=Date.parse('2026-11-20T14:54:55.662Z');
const TEAM='team-2k12lgb650',USER='usr-2m7b1144d9',AGENT='agt-2m7buribzz';
const ident=TEAM+'/'+USER+'/'+AGENT;
const rd=p=>{try{return fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean)}catch{return[]}};
const inWin=ts=>{const t=Date.parse(ts);return Number.isFinite(t)&&t>=FROM&&t<=TO};
const plog=[...rd('D:/TDB/data/logs/persona-injection.jsonl'),...rd('D:/TDB/data/logs/persona-injection.jsonl.1')];
const win=plog.filter(e=>inWin(e.ts)).filter(e=>e.identity===ident);
const sr=win.filter(e=>e.event==='section-read');
console.log('tenant section-read rows',sr.length,'with cardHash',sr.filter(e=>e.cardHash).length,'distinct sessions',new Set(sr.map(e=>e.sessionId)).size);
const jr=[...rd('D:/TDB/data/logs/recall/recall-journal-'+TEAM+'-'+AGENT+'.jsonl'),...rd('D:/TDB/data/logs/recall/recall-journal-'+TEAM+'-'+AGENT+'.jsonl.1')];
const inj=jr.filter(r=>r&&r.soul&&inWin(r.ts));
console.log('journal injections in window',inj.length);
const sample=inj[inj.length-1];
console.log('sample soul keys',JSON.stringify(Object.keys(sample.soul)));
console.log('sample injection keys',JSON.stringify(Object.keys(sample.soul.injection||{})));
const vols=inj.filter(r=>r.soul.injection&&r.soul.injection.volatile);
console.log('volatile rows',vols.length);
const pc=inj.filter(r=>JSON.stringify(r).includes('personaChars'));
console.log('rows containing personaChars',pc.length);
const vk=new Map();for(const r of vols){for(const k of Object.keys(r.soul.injection.volatile))vk.set(k,(vk.get(k)||0)+1)}
console.log('volatile key histogram',JSON.stringify([...vk]));
