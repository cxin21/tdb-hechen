
import fs from 'node:fs';
const B='http://127.0.0.1:8420';
const T='team-2k12lgb650', U='usr-2m7b1144d9', A='agt-2m7buribzz';
async function probe(path){ try{ const r=await fetch(B+path); const body=await r.text(); return {path, status:r.status, body:body.replace(/\s+/g,' ').slice(0,120)}; }catch(e){ return {path, status:'ERR', body:String(e).slice(0,80)}; } }
const paths=[
 '/v3/soul/card?team='+T+'&user='+U+'&agent='+A,
 '/v3/soul/card?team='+T+'&user='+U+'&agent='+A+'&hours=0.5',
 '/v3/soul/card',
 '/v3/soul/turn?team='+T+'&user='+U+'&agent='+A,
 '/v3/soul/turn?team='+T+'&user='+U+'&agent='+A+'&hours=0.5',
 '/v3/soul/labels?team='+T+'&user='+U+'&agent='+A,
 '/v3/soul/trait-state?team='+T+'&user='+U+'&agent='+A,
 '/v3/soul/emotions?team='+T+'&user='+U+'&agent='+A,
 '/v3/soul/scene-ledger?team='+T+'&user='+U+'&agent='+A,
 '/v3/soul/scene-ledger?team='+T+'&user='+U+'&agent='+A+'&hours=0.5',
 '/v3/soul/injection/stats',
 '/v3/soul/injection/stats?team='+T+'&user='+U+'&agent='+A+'&hours=0.5',
 '/health',
];
for(const p of paths){ const o=await probe(p); console.log(String(o.status).padEnd(4), o.path, '|', o.body.slice(0,110)); }

const stem='recall-journal-'+T+'-'+A;
const files=['D:/TDB/data/logs/recall/'+stem+'.jsonl','D:/TDB/data/logs/recall/'+stem+'.1.jsonl'];
const s=(await (await fetch(B+'/v3/soul/injection/stats?team='+T+'&user='+U+'&agent='+A+'&hours=168')).json()).data;
const fromMs=Date.parse(s.window.from), toMs=Date.parse(s.window.to);
let injTurnNum=0, injTurnNull=0, recTurnNum=0, recRows=0, injVolRows=0, injVolPersona=0;
for(const f of files) for(const line of fs.readFileSync(f,'utf8').split('\n')){
  if(!line.trim())continue; let p; try{p=JSON.parse(line)}catch{continue}
  const ts=typeof p.ts==='string'?Date.parse(p.ts):NaN; if(!Number.isFinite(ts)||ts<fromMs||ts>toMs)continue;
  if(p.kind==='injection'){
    if(p.turn===null||p.turn===undefined) injTurnNull++; else injTurnNum++;
    if(p.volatile!==undefined){ injVolRows++; if(typeof p.volatile.personaChars==='number') injVolPersona++; }
  } else { recRows++; if(typeof p.turn==='number') recTurnNum++; }
}
console.log('=== TURN/PERSONA ===');
console.log(JSON.stringify({injTurnNum, injTurnNull, recRows, recTurnNum, injVolRows, injVolPersona, prodPairs:s.pairs, prodPairStrategy:s.pairStrategy}));
