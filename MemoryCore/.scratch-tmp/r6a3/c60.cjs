const fs=require('fs');
const base='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz';
const dir=base+'/scene_blocks';
const files=fs.readdirSync(dir).filter(f=>f.endsWith('.md'));
const heatCount={};
const perBlock=[];
for(const f of files){
  const t=fs.readFileSync(dir+'/'+f,'utf8');
  const hs=[...t.matchAll(/- \[heat:(\d+)\] /g)].map(m=>Number(m[1]));
  for(const h of hs) heatCount[h]=(heatCount[h]||0)+1;
  perBlock.push({f,claims:hs.length,heats:hs});
}
console.log('FILES',files.length,'CLAIMS',perBlock.reduce((a,b)=>a+b.claims,0));
console.log('HEAT_DIST',JSON.stringify(Object.entries(heatCount).sort((a,b)=>Number(a[0])-Number(b[0]))));
const rows=fs.readFileSync(base+'/logs/scene-compaction.jsonl','utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l));
const block='MemoryCore-提案门与Issue工单流水线总账.md';
const cur=fs.readFileSync(dir+'/'+block,'utf8');
const drops=rows.filter(r=>r.block===block).flatMap(r=>r.droppedClaimTexts||[]);
const uniq=[...new Set(drops)];
const presentNow=uniq.filter(c=>cur.includes(String(c).trim().slice(0,15)));
console.log('BLOCK',block,'dropRows',rows.filter(r=>r.block===block).length,'dropEvents',drops.length,'uniqDropped',uniq.length,'STILL_PRESENT_NOW',presentNow.length);
console.log('SAMPLE_STILL_PRESENT',JSON.stringify(presentNow.slice(0,3).map(s=>String(s).slice(0,50))));
