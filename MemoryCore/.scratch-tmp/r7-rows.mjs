
import fs from 'node:fs';
const TEAM='team-2k12lgb650', USER='usr-2m7b1144d9', AGENT='agt-2m7buribzz';
const base='http://127.0.0.1:8420/v3/soul/injection/stats?team='+TEAM+'&user='+USER+'&agent='+AGENT+'&hours=168';
const res = await fetch(base);
const d = await res.json();
const s = d.data;
const fromMs = Date.parse(s.window.from), toMs = Date.parse(s.window.to);
// mimic journalFilesOf: base + .1
const dir='D:/TDB/data/logs/recall';
const stem='recall-journal-'+TEAM+'-'+AGENT;
const files=[dir+'/'+stem+'.jsonl', dir+'/'+stem+'.1.jsonl'].filter(f=>fs.existsSync(f));
let inj=0, recallRows=0, usageSkipped=0, testRows=0;
for(const f of files){
  for(const line of fs.readFileSync(f,'utf8').split('\n')){
    if(!line.trim()) continue;
    let p; try{p=JSON.parse(line)}catch{continue}
    const ts=typeof p.ts==='string'?Date.parse(p.ts):NaN;
    if(!Number.isFinite(ts)||ts<fromMs||ts>toMs) continue;
    if(p.kind!=='injection'){ if(p.sessionKey!==undefined) recallRows++; continue; }
    if(p.usage!==undefined && p.card===undefined && p.volatile===undefined && p.failReason===undefined){ usageSkipped++; continue; }
    inj++;
  }
}
console.log(JSON.stringify({prodRows:s.rows, myInj:inj, usageRows:s.usage?.rows, myUsageSkipped:usageSkipped, recallRows,
  prodPairs:s.pairs, prodStrategy:s.pairStrategy, prodProof:{t:s.proof.textHashMatched, m:s.proof.renders.matched, sr:s.proof.sectionReadCount, sch:s.proof.sectionCardHashCount, swp:s.proof.sessionsWithProof, sr2:s.proof.renders.rows, h:s.proof.renders.hashes}}, null, 1));
