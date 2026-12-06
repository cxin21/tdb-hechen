const fs=require('fs');
const base='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz';
const rows=fs.readFileSync(base+'/logs/scene-compaction.jsonl','utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l));
const dir=base+'/scene_blocks';
const agg={};
for(const r of rows){const b=r.block;agg[b]=agg[b]||{rows:0,dc:0,de:0};agg[b].rows++;agg[b].dc+=r.droppedClaims||0;agg[b].de+=r.droppedEvents||0}
const out=[];
for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.md'))){
  const t=fs.readFileSync(dir+'/'+f,'utf8');
  const m=t.match(/## 主张\n([\s\S]*?)\n\n## /);
  const body=(m?m[1]:'').trim();
  const n=(body.match(/^- /gm)||[]).length;
  const a=agg[f]||{rows:0,dc:0,de:0};
  out.push({block:f.slice(0,26),passRows:a.rows,droppedClaims:a.dc,droppedEvents:a.de,claimsNow:n,bytes:Buffer.byteLength(t)});
}
out.sort((x,y)=>y.droppedClaims-x.droppedClaims);
console.log(JSON.stringify(out));
// inter-pass gaps
const bySec=new Map();
for(const r of rows){const s=String(r.ts).slice(0,19);if(!bySec.has(s))bySec.set(s,1)}
const secs=[...bySec.keys()].sort();
const gaps=[];for(let i=1;i<secs.length;i++)gaps.push((new Date(secs[i]+'Z')-new Date(secs[i-1]+'Z'))/1000);
gaps.sort((a,b)=>a-b);
console.log('GAPS_SEC min',gaps[0],'median',gaps[Math.floor(gaps.length/2)],'max',gaps[gaps.length-1],'n',gaps.length);
console.log('GAPS_UNDER_3600',gaps.filter(g=>g<3600).length);
