
import fs from 'node:fs';
const T='team-2k12lgb650',U='usr-2m7b1144d9',A='agt-2m7buribzz';
const s=(await (await fetch('http://127.0.0.1:8420/v3/soul/injection/stats?team='+T+'&user='+U+'&agent='+A+'&hours=168')).json()).data;
const fromMs=Date.parse(s.window.from);
const FORB=['我的设定','我的特质是','你改这个干什么'];
let inWin=0, withForb=0; const perTenant={};
for(const line of fs.readFileSync('D:/TDB/data/logs/soul-card-renders.jsonl','utf8').split('\n')){
  if(!line.trim())continue; let p; try{p=JSON.parse(line)}catch{continue}
  if(typeof p.textHash!=='string'||!/^[0-9a-f]{64}$/u.test(p.textHash))continue;
  const at=Date.parse(p.ts); if(!Number.isFinite(at)||at<fromMs)continue;
  inWin++;
  const sig=Array.isArray(p.signatures)?p.signatures:[];
  if(sig.some(x=>FORB.includes(x))){withForb++; const k=(p.teamId||'?'); perTenant[k]=(perTenant[k]||0)+1;}
}
console.log(JSON.stringify({windowFrom:s.window.from, ledgerRowsInWindow:inWin, rowsWithForbiddenSig:withForb, perTenant, prodSignatures:s.embodiment.signatures, prodBySignature:Object.keys(s.embodiment.bySignature)}));
