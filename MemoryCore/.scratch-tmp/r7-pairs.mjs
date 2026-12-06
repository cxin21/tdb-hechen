
import fs from 'node:fs';
const TEAM='team-2k12lgb650', USER='usr-2m7b1144d9', AGENT='agt-2m7buribzz';
const s=(await (await fetch('http://127.0.0.1:8420/v3/soul/injection/stats?team='+TEAM+'&user='+USER+'&agent='+AGENT+'&hours=168')).json()).data;
const fromMs=Date.parse(s.window.from), toMs=Date.parse(s.window.to);
const stem='recall-journal-'+TEAM+'-'+AGENT;
const files=['D:/TDB/data/logs/recall/'+stem+'.jsonl','D:/TDB/data/logs/recall/'+stem+'.1.jsonl'].filter(f=>fs.existsSync(f));
const inj=new Map(), rec=new Map(); let cardRows=0;
for(const f of files){
  for(const line of fs.readFileSync(f,'utf8').split('\n')){
    if(!line.trim()) continue;
    let p; try{p=JSON.parse(line)}catch{continue}
    const ts=typeof p.ts==='string'?Date.parse(p.ts):NaN;
    if(!Number.isFinite(ts)||ts<fromMs||ts>toMs) continue;
    if(p.kind==='injection'){
      if(p.usage!==undefined && p.card===undefined && p.volatile===undefined && p.failReason===undefined) continue;
      const sk=p.sessionKey; if(sk===undefined) continue;
      const a=inj.get(sk); if(a)a.push(p); else inj.set(sk,[p]);
      if(p.card!==undefined && p.card.hash!=='') cardRows++;
    } else if(p.sessionKey!==undefined){ const a=rec.get(sk0(p)); }
  }
}
function sk0(p){return p.sessionKey}
// rebuild recall map properly
rec.clear();
for(const f of files){
  for(const line of fs.readFileSync(f,'utf8').split('\n')){
    if(!line.trim()) continue;
    let p; try{p=JSON.parse(line)}catch{continue}
    const ts=typeof p.ts==='string'?Date.parse(p.ts):NaN;
    if(!Number.isFinite(ts)||ts<fromMs||ts>toMs) continue;
    if(p.kind==='injection') continue;
    if(p.sessionKey===undefined) continue;
    const a=rec.get(p.sessionKey); if(a)a.push(p); else rec.set(p.sessionKey,[p]);
  }
}
let matched=0; for(const sk of rec.keys()) if(inj.has(sk)) matched++;
console.log(JSON.stringify({prodSectionReadCount:s.proof.sectionReadCount,myCardRows:cardRows,prodPairsMatched:s.pairs.matched,myMatched:matched,sessInj:inj.size,sessRecall:rec.size,rowsProd:s.rows,ledgerRows:s.proof.renders.rows,hashes:s.proof.renders.hashes}));
