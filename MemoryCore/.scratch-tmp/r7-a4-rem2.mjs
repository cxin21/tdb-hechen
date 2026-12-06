
import fs from 'node:fs';
const T='team-2k12lgb650', U='usr-2m7b1144d9', A='agt-2m7buribzz';
const s=(await (await fetch('http://127.0.0.1:8420/v3/soul/injection/stats?team='+T+'&user='+U+'&agent='+A+'&hours=168')).json()).data;
const fromMs=Date.parse(s.window.from), toMs=Date.parse(s.window.to);
const TEST=/^(?:test-)|(?:-test$)|(?:-key$)/;
const files=['D:/TDB/data/logs/persona-injection.jsonl','D:/TDB/data/logs/persona-injection.jsonl.1'].filter(f=>{try{return fs.statSync(f).isFile()}catch{return false}});
const un={sectionRead:0,noCard:0,emptySegment:0,noSession:0,cardBound:0,cardBoundEmpty:0,cleared:0,unconfiguredCleared:0,other:0};
for(const f of files) for(const line of fs.readFileSync(f,'utf8').split('\n')){
  if(!line.trim())continue; let p; try{p=JSON.parse(line)}catch{continue}
  const ts=Date.parse(p.ts); if(!Number.isFinite(ts)||ts<fromMs)continue;
  const id=typeof p.identity==='string'?p.identity:undefined;
  const parts=id===undefined?[]:id.split('/');
  if(parts.some(x=>typeof x==='string'&&x!==''&&TEST.test(x)))continue;
  if(!(parts.length<3||parts.slice(0,3).some(x=>x==='')))continue;
  const ev=p.event;
  if(ev==='section-read'){ un.sectionRead++;
    const reason=typeof p.reason==='string'?p.reason:undefined;
    const sidNone=p.sidSource==='none';
    if(reason==='no-card')un.noCard++; else if(reason==='empty-segment')un.emptySegment++; else if(sidNone)un.noSession++;
  }
  if(ev==='card-bound'){ if((p.chars||0)>0)un.cardBound++; else un.cardBoundEmpty++; }
  if(ev==='card-cleared'){ un.cleared++; if(p.reason==='unconfigured')un.unconfiguredCleared++; }
  if(ev!=='section-read'&&ev!=='card-bound'&&ev!=='card-bound-failed'&&ev!=='card-cleared')un.other++;
}
const stem='recall-journal-'+T+'-'+A;
const jf=['D:/TDB/data/logs/recall/'+stem+'.jsonl','D:/TDB/data/logs/recall/'+stem+'.1.jsonl'].filter(f=>fs.existsSync(f));
const injSess=new Set(); const recRows=[]; let recRowNoSess=0;
for(const f of jf) for(const line of fs.readFileSync(f,'utf8').split('\n')){
  if(!line.trim())continue; let p; try{p=JSON.parse(line)}catch{continue}
  const ts=Date.parse(p.ts); if(!Number.isFinite(ts)||ts<fromMs||ts>toMs)continue;
  if(p.kind==='injection'){
    const whyUsage=p.usage!==undefined&&p.card===undefined&&p.volatile===undefined&&p.failReason===undefined;
    if(whyUsage)continue;
    if(p.sessionKey!==undefined)injSess.add(p.sessionKey);
  } else { recRows.push(p); if(p.sessionKey===undefined)recRowNoSess++; }
}
let sroRows=0; for(const r of recRows){ if(r.sessionKey===undefined||!injSess.has(r.sessionKey))sroRows++; }
const cmp=(n,prod,mine)=>console.log((prod===mine?'OK  ':'DIFF')+'  '+n.padEnd(30)+' prod='+JSON.stringify(prod)+' mine='+JSON.stringify(mine));
cmp('serverRenderOnly(rows)',s.serverRenderOnly,sroRows);
cmp('unattributed.sectionRead',s.plugin.unattributed.sectionRead,un.sectionRead);
cmp('unattributed.noCard',s.plugin.unattributed.noCard,un.noCard);
cmp('unattributed.emptySegment',s.plugin.unattributed.emptySegment,un.emptySegment);
cmp('unattributed.noSession',s.plugin.unattributed.noSession,un.noSession);
cmp('unattributed.cardBound',s.plugin.unattributed.cardBound,un.cardBound);
cmp('unattributed.cardBoundEmpty',s.plugin.unattributed.cardBoundEmpty,un.cardBoundEmpty);
cmp('unattributed.cleared',s.plugin.unattributed.cleared,un.cleared);
cmp('unattributed.unconfigured',s.plugin.unattributed.unconfiguredCleared,un.unconfiguredCleared);
cmp('unattributed.other',s.plugin.unattributed.other,un.other);
cmp('sum(noIdentityRows)',s.plugin.noIdentityRows,un.sectionRead+un.cardBound+un.cardBoundEmpty+un.cleared+un.other+(s.plugin.unattributed.cardBoundFailed?0:0));
console.log('recRows total',recRows.length,'recRowsNoSess',recRowNoSess,'injSess',injSess.size);
