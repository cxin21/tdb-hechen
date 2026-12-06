const fs=require('fs');
const base='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz';
const rows=fs.readFileSync(base+'/logs/scene-compaction.jsonl','utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l));
const secs=[...new Set(rows.map(r=>String(r.ts).slice(0,19)))].sort().map(s=>new Date(s+'Z').getTime());
let maxWin=0,arg=0;
for(let i=0;i<secs.length;i++){let c=0;for(let j=i;j<secs.length&&secs[j]-secs[i]<3600000;j++)c++;if(c>maxWin){maxWin=c;arg=i}}
console.log('MAX_ROLLING_60MIN',maxWin,'at',new Date(secs[arg]).toISOString());
// also 30min bucket? and same-minute dedupe
const perMin={};for(const t of secs){const k=new Date(t).toISOString().slice(0,16);perMin[k]=(perMin[k]||0)+1}
console.log('MAX_PER_MINUTE',Math.max(...Object.values(perMin)));
console.log('HOUR08_TIMES',secs.filter(t=>{const h=new Date(t).toISOString().slice(11,13);return h==='08'}).map(t=>new Date(t).toISOString().slice(11,19)).join(' '));
