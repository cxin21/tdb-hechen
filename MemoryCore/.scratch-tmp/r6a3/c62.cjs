const fs=require('fs');
const base='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz';
const rows=fs.readFileSync(base+'/logs/scene-compaction.jsonl','utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l));
// group by second -> pass
const bySec=new Map();
for(const r of rows){const s=String(r.ts).slice(0,19);if(!bySec.has(s))bySec.set(s,new Set());bySec.get(s).add(r.block)}
const passes=[...bySec.entries()].map(([s,b])=>({s,n:b.size})).sort();
const perHour={};
for(const p of passes){const h=p.s.slice(0,13);perHour[h]=(perHour[h]||0)+1}
console.log('PASSES_TOTAL',passes.length);
console.log('PASSES_PER_HOUR',JSON.stringify(perHour));
console.log('BLOCKS_PER_PASS_DIST',JSON.stringify(passes.reduce((a,p)=>{a[p.n]=(a[p.n]||0)+1;return a},{})));
console.log('FIRST_LAST',JSON.stringify([passes[0],passes[passes.length-1]]));
// pin at cap
const dir=base+'/scene_blocks';
const sizes=fs.readdirSync(dir).filter(f=>f.endsWith('.md')).map(f=>({f:f.slice(0,30),b:Buffer.byteLength(fs.readFileSync(dir+'/'+f,'utf8'))}));
console.log('SIZES',JSON.stringify(sizes));
// empty claims sections
let empty=0,nonEmpty=0,claimLens=[];
for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.md'))){
  const t=fs.readFileSync(dir+'/'+f,'utf8');
  const m=t.match(/## 主张\n([\s\S]*?)\n\n## /);
  const body=(m?m[1]:'').trim();
  if(!body){empty++}else{nonEmpty++;claimLens.push({f:f.slice(0,24),n:(body.match(/^- /gm)||[]).length})}
}
console.log('CLAIMS_SECTION',JSON.stringify({empty,nonEmpty,claimLens}));
