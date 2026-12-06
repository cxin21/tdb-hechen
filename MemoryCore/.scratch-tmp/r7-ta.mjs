
import fs from 'node:fs';
const rows=fs.readFileSync('D:/TDB/data/logs/persona-injection.jsonl','utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
const ta=rows.filter(r=>r.event==='turn-append');
console.log('turn-append',ta.length);
console.log('keys of last',JSON.stringify(Object.keys(ta[ta.length-1])));
const withState=ta.filter(r=>r.state!==undefined).length;
const withPC=ta.filter(r=>r.personaChars!==undefined).length;
const withISL=ta.filter(r=>r.injectedStateLines!==undefined).length;
console.log('with state',withState,'with personaChars',withPC,'with injectedStateLines',withISL);
console.log('last full',JSON.stringify(ta[ta.length-1]).slice(0,900));
const sr=rows.filter(r=>r.event==='section-read');
console.log('section-read keys',JSON.stringify(Object.keys(sr[0]||{})));
