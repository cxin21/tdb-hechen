
import fs from 'node:fs';
const T='team-2k12lgb650', U='usr-2m7b1144d9', A='agt-2m7buribzz';
const s=(await (await fetch('http://127.0.0.1:8420/v3/soul/injection/stats?team='+T+'&user='+U+'&agent='+A+'&hours=168')).json()).data;
const fromMs=Date.parse(s.window.from), toMs=Date.parse(s.window.to);
const TEST=/^(?:test-)|(?:-test$)|(?:-key$)/;
const files=['D:/TDB/data/logs/persona-injection.jsonl','D:/TDB/data/logs/persona-injection.jsonl.1'].filter(f=>{try{return fs.statSync(f).isFile()}catch{return false}});
const un={sectionRead:0,cleared:0,cardBoundEmpty:0,noCard:0,emptySegment:0,noSession:0,other:0};
for(const f of files) for(const line of fs.readFileSync(f,'utf8').split('\n')){
  if(!line.trim())continue; let p; try{p=JSON.parse(line)}catch{continue}
  const ts=Date.parse(p.ts); if(!Number.isFinite(ts)||ts<fromMs)continue;
  const id=typeof p.identity==='string'?p.identity:undefined;
  const parts=id===undefined?[]:id.split('/');
  if(parts.some(x=>typeof x==='string'&&x!==''&&TEST.test(x)))continue;
  if(!(parts.length<3||parts.slice(0,3).some(x=>x==='')))continue;
  const ev=p.event;
  if(ev==='section-read')un.sectionRead++;
  else if(ev==='card-cleared')un.cleared++;
  else if(ev==='card-bound'){ if((p.chars||0)<=0)un.cardBoundEmpty++; else un.other++; }
  else un.other++;
}
const stem='recall-journal-'+T+'-'+A;
const jf=['D:/TDB/data/logs/recall/'+stem+'.jsonl','D:/TDB/data/logs/recall/'+stem+'.1.jsonl'].filter(f=>fs.existsSync(f));
let volRows=0, skipped=0; const fail={http_status:0,timeout:0,empty:0,parse:0,section_install_failed:0};
const injSess=new Map(), recSess=new Map(); const cardRows=[];
for(const f of jf) for(const line of fs.readFileSync(f,'utf8').split('\n')){
  if(!line.trim())continue; let p; try{p=JSON.parse(line)}catch{continue}
  const ts=Date.parse(p.ts); if(!Number.isFinite(ts)||ts<fromMs||ts>toMs)continue;
  if(p.kind==='injection'){
    if(p.usage!==undefined&&p.card===undefined&&p.volatile===undefined&&p.failReason===undefined)continue;
    if(p.volatile!==undefined){volRows++; if(p.volatile.skipped===true)skipped++;}
    if(typeof p.failReason==='string'&&fail[p.failReason]!==undefined)fail[p.failReason]++;
    if(p.card!==undefined&&p.card.hash!=='')cardRows.push(p);
    if(p.sessionKey!==undefined){const a=injSess.get(p.sessionKey);a?a.push(p):injSess.set(p.sessionKey,[p]);}
  } else if(p.sessionKey!==undefined){const a=recSess.get(p.sessionKey);a?a.push(p):recSess.set(p.sessionKey,[p]);}
}
let sro=0; for(const k of recSess.keys()) if(!injSess.has(k))sro++;
const lc=cardRows.sort((a,b)=>Date.parse(b.ts)-Date.parse(a.ts))[0];
console.log(JSON.stringify({prod:{unattributed:s.plugin.unattributed,volatileCounts:s.volatileCounts,failReasons:s.failReasons,serverRenderOnly:s.serverRenderOnly,lastCard:s.lastCard},mine:{un,volRows,skipped,fail,serverRenderOnly:sro,lastCard:lc?{version:lc.card.version,hash:lc.card.hash,chars:lc.card.chars,ts:lc.ts}:null}},null,1));
