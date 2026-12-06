import fs from 'node:fs';
const p='D:/TDB/data/logs/persona-injection.jsonl';
const lines=fs.readFileSync(p,'utf8').split('\n').filter(Boolean);
const ev=[]; for(const l of lines){ try{ev.push(JSON.parse(l))}catch{} }
const bySess=new Map();
for(const e of ev){
  const sid=e.sessionId||e.session||'(none)';
  const a=bySess.get(sid)||{sid,ok:0,nc:0,other:0,reasons:{},first:null,last:null,kinds:{},bound:[]};
  const k=e.event||e.kind||'?'; a.kinds[k]=(a.kinds[k]||0)+1;
  const t=e.ts||e.at||e.time; if(t){ if(!a.first||t<a.first)a.first=t; if(!a.last||t>a.last)a.last=t; }
  if(k==='section-read'){ if(e.reason==='no-card'){a.nc++;a.reasons[e.reason]=(a.reasons[e.reason]||0)+1;} else if((e.chars||0)>0){a.ok++;} else {a.other++; a.reasons[e.reason||'zero-chars']=(a.reasons[e.reason||'zero-chars']||0)+1;} }
  if(k==='card-bound') a.bound.push({t,v:e.version,hash:e.hash});
  bySess.set(sid,a);
}
// sessions with ok>0 then many no-card afterwards
const sus=[];
for(const a of bySess.values()){
  if(a.ok>0 && a.nc>20){ sus.push({sid:a.sid,ok:a.ok,nc:a.nc,bound:a.bound.length,first:a.first,last:a.last,reasons:a.reasons}); }
}
sus.sort((x,y)=>y.nc-x.nc);
console.log('SUSPECT',JSON.stringify(sus.slice(0,8),null,1));
const s=bySess.get('session-9b404d96')||[...bySess.values()].find(x=>x.sid.startsWith('session-9b404d96'));
console.log('S9B',JSON.stringify(s&&{...s,bound:s.bound.slice(0,5)}));
// sample raw lines for that session
const raw=ev.filter(e=>(e.sessionId||'').startsWith('session-9b404d96')).slice(0,4);
console.log('RAW9B',JSON.stringify(raw,null,1).slice(0,2000));
dbg();
function dbg(){}
