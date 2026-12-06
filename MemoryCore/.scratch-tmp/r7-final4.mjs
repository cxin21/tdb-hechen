
import fs from 'node:fs';
const TEAM='team-2k12lgb650',AGENT='agt-2m7buribzz';
const rd=p=>{try{return fs.readFileSync(p,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean)}catch{return[]}};
const jr=[...rd('D:/TDB/data/logs/recall/recall-journal-'+TEAM+'-'+AGENT+'.jsonl'),...rd('D:/TDB/data/logs/recall/recall-journal-'+TEAM+'-'+AGENT+'.jsonl.1')];
const withVol=jr.filter(r=>JSON.stringify(r).includes('"volatile"'));
console.log('rows with volatile anywhere',withVol.length,'of',jr.length);
if(withVol.length){const s=withVol[withVol.length-1];console.log('top keys',JSON.stringify(Object.keys(s)));console.log('soul keys',JSON.stringify(Object.keys(s.soul||{})));console.log('volPath',JSON.stringify(s.soul&&s.soul.volatile||s.volatile||null));}
const pc=jr.filter(r=>JSON.stringify(r).includes('personaChars'));
console.log('personaChars rows total',pc.length);
const injKeys=new Map();
for(const r of jr){const inj=r.soul&&r.soul.injection;if(inj)for(const k of Object.keys(inj))injKeys.set(k,(injKeys.get(k)||0)+1)}
console.log('injection key histogram',JSON.stringify([...injKeys]));
console.log('last injection sample',JSON.stringify((jr.filter(r=>r.soul&&r.soul.injection).slice(-1)[0]||{}).slice?undefined:null).slice(0,10));
