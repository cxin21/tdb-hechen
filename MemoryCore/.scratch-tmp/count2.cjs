
const fs=require('fs');
const files=['D:/TDB/data/logs/persona-injection.jsonl','D:/TDB/data/logs/persona-injection.jsonl.1'].filter(f=>fs.existsSync(f));
const rows=[];
for(const f of files){for(const l of fs.readFileSync(f,'utf8').split(/\r?\n/)){if(!l.trim())continue;try{rows.push(JSON.parse(l))}catch{}}}
const since=Date.parse('2026-11-19T04:51:52.867Z');
const w=rows.filter(r=>Date.parse(r.ts)>=since);
const cnt=(arr,fn)=>{const m={};for(const r of arr){const k=fn(r);m[k]=(m[k]||0)+1}return m};
const withId=w.filter(r=>typeof r.identity==='string'&&r.identity.length>0);
console.log('window',w.length,'withIdentityField',withId.length,'without',w.length-withId.length);
console.log('identityValues',JSON.stringify(cnt(withId,r=>r.identity)).slice(0,600));
console.log('withId byEvent',JSON.stringify(cnt(withId,r=>r.event)));
console.log('noId byEvent',JSON.stringify(cnt(w.filter(r=>!r.identity),r=>r.event)));
const target=withId.filter(r=>r.identity==='team-2k12lgb650/usr-2m7b1144d9/agt-2m7buribzz');
console.log('targetIdentity rows',target.length,JSON.stringify(cnt(target,r=>r.event)));
const tcb=target.filter(r=>r.event==='card-bound');
console.log('target card-bound',tcb.length,'chars0',tcb.filter(r=>!r.chars).length);
console.log('target cb-failed',target.filter(r=>r.event==='card-bound-failed').length, JSON.stringify(cnt(target.filter(r=>r.event==='card-bound-failed'),r=>r.reason)));
const cbf=w.filter(r=>r.event==='card-bound-failed');
console.log('all cb-failed',cbf.length,'identities',JSON.stringify(cnt(cbf,r=>r.identity||'(none)')).slice(0,400),'reasons',JSON.stringify(cnt(cbf,r=>r.reason)));
console.log('cb-failed sample',JSON.stringify(cbf.slice(-2)).slice(0,800));
const cbEmpty=w.filter(r=>r.event==='card-bound'&&!r.chars);
console.log('cbEmpty sample',JSON.stringify(cbEmpty.slice(-1)).slice(0,500));
console.log('usage/overlap rows',w.filter(r=>r.usage).length);
