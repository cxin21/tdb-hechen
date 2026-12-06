
import fs from 'node:fs';
const T='team-2k12lgb650', U='usr-2m7b1144d9', A='agt-2m7buribzz';
const s=(await (await fetch('http://127.0.0.1:8420/v3/soul/injection/stats?team='+T+'&user='+U+'&agent='+A+'&hours=168')).json()).data;
const fromMs=Date.parse(s.window.from);
const TEST=/^(?:test-)|(?:-test$)|(?:-key$)/;
const files=['D:/TDB/data/logs/persona-injection.jsonl','D:/TDB/data/logs/persona-injection.jsonl.1'].filter(f=>{try{return fs.statSync(f).isFile()}catch{return false}});
const agg={rows:0,sectionRead:0,cardBound:0,cardBoundEmpty:0,cardEmpty:0,cardBoundFailed:0,otherRows:0,noIdentityRows:0,excludedTestRows:0,sectionCardHashCount:0,cleared:0};
const sectBySess=new Map();
let sizeTotal=0;
for(const f of files){ sizeTotal+=fs.statSync(f).size;
  for(const line of fs.readFileSync(f,'utf8').split('\n')){
    if(!line.trim())continue; let p; try{p=JSON.parse(line)}catch{continue}
    const ts=Date.parse(p.ts); if(!Number.isFinite(ts)||ts<fromMs)continue;
    const id=typeof p.identity==='string'?p.identity:undefined;
    const parts=id===undefined?[]:id.split('/');
    const isTest=parts.some(x=>typeof x==='string'&&x!==''&&TEST.test(x));
    if(isTest){ agg.excludedTestRows++; continue; }
    const ev=p.event;
    if(parts.length<3||parts.slice(0,3).some(x=>x==='')){ agg.noIdentityRows++; continue; }
    if(parts[0]!==T)continue;
    if(parts[2]!==A)continue;
    if(parts[1]!==U)continue;
    if(ev==='section-read'){ agg.sectionRead++; agg.rows++;
      if(typeof p.cardHash==='string'&&p.cardHash!==''){ agg.sectionCardHashCount++; const b=sectBySess.get(p.sessionId)||new Set(); b.add(p.cardHash); sectBySess.set(p.sessionId,b); }
    } else if(ev==='card-bound'){ agg.rows++; if((p.chars||0)>0)agg.cardBound++; else agg.cardBoundEmpty++; }
    else if(ev==='card-bound-failed'){ agg.rows++; agg.cardBoundFailed++; }
    else if(ev==='card-empty'){ agg.rows++; agg.cardEmpty++; }
    else if(ev==='card-cleared'){ agg.cleared++; }
    else { agg.otherRows++; }
  }
}
const mine={...agg, sectionCardHashCount:agg.sectionCardHashCount};
const P=s.plugin;
const cmp=(n,prod,mine)=>console.log((prod===mine?'OK  ':'DIFF')+'  '+n.padEnd(24)+' prod='+JSON.stringify(prod)+' mine='+JSON.stringify(mine));
cmp('plugin.rows',P.rows,agg.rows);
cmp('plugin.sectionRead',P.sectionRead,agg.sectionRead);
cmp('plugin.cardBound',P.cardBound,agg.cardBound);
cmp('plugin.cardBoundEmpty',P.cardBoundEmpty,agg.cardBoundEmpty);
cmp('plugin.cardEmpty',P.cardEmpty,agg.cardEmpty);
cmp('plugin.cardBoundFailed',P.cardBoundFailed,agg.cardBoundFailed);
cmp('plugin.noIdentityRows',P.noIdentityRows,agg.noIdentityRows);
cmp('plugin.excludedTestRows',P.excludedTestRows,agg.excludedTestRows);
cmp('proof.sectionCardHashCount',s.proof.sectionCardHashCount,agg.sectionCardHashCount);
cmp('plugin.unattributed.cleared',P.unattributed.cleared,agg.cleared);
console.log('files scanned',files.map(f=>f+' '+(fs.statSync(f).size/1048576).toFixed(2)+'MB'), 'total '+(sizeTotal/1048576).toFixed(2)+'MB');
