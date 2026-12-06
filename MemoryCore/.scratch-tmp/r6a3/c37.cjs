const fs=require('fs'),path=require('path');
const base='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz';
const rows=fs.readFileSync(base+'/logs/scene-compaction.jsonl','utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
// pick the block with 3 distinct repeated texts
const target='NCC-单测录制回放与远程连接改造.md';
const rs=rows.filter(r=>r.block===target);
const c={};for(const r of rs)for(const t of (r.droppedClaimTexts||[])){const k=String(t).trim();c[k]=(c[k]||0)+1;}
const file=fs.readFileSync(path.join(base,'scene_blocks',target),'utf8');
console.log('BLOCK',target,'fileBytes='+file.length,'passes='+rs.length);
for(const [t,n] of Object.entries(c)) console.log('  dropped x'+n,'present_in_file='+file.includes(t.slice(0,25)),JSON.stringify(t.slice(0,60)));
// same for 数字人
const t2='数字人插件-代回巡检与故障处置.md';
const rs2=rows.filter(r=>r.block===t2);const c2={};for(const r of rs2)for(const t of (r.droppedClaimTexts||[])){const k=String(t).trim();c2[k]=(c2[k]||0)+1;}
const f2=fs.readFileSync(path.join(base,'scene_blocks',t2),'utf8');
for(const [t,n] of Object.entries(c2)) console.log('  [2] dropped x'+n,'present='+f2.includes(t.slice(0,25)),JSON.stringify(t.slice(0,60)));
