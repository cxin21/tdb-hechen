
import fs from 'node:fs';
const stem='recall-journal-team-2k12lgb650-agt-2m7buribzz';
const files=['D:/TDB/data/logs/recall/'+stem+'.jsonl','D:/TDB/data/logs/recall/'+stem+'.1.jsonl'];
const rows=[];
for(const f of files) for(const line of fs.readFileSync(f,'utf8').split('\n')){
  if(!line.trim())continue; let p; try{p=JSON.parse(line)}catch{continue}
  if(p.kind!=='injection')continue;
  if(p.card!==undefined) rows.push(p);
}
console.log('card rows total',rows.length);
console.log('first',rows[0]&&JSON.stringify(rows[0]).slice(0,400));
const ts=rows.map(r=>Date.parse(r.ts)).sort((a,b)=>a-b);
console.log('ts range',new Date(ts[0]).toISOString(),new Date(ts[ts.length-1]).toISOString());
// how many within last 168h
const from=Date.now()-168*3600*1000;
console.log('in 168h',rows.filter(r=>Date.parse(r.ts)>=from).length);
console.log('sample window row',JSON.stringify(rows.filter(r=>Date.parse(r.ts)>=from)[0]||null).slice(0,600));
