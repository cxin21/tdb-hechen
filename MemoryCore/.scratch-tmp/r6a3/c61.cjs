const fs=require('fs');
const base='D:/TDB/data/profiles/team%3Ateam-2k12lgb650%7Cuser%3Ausr-2m7b1144d9%7Cagent%3Aagt-2m7buribzz';
const dir=base+'/scene_blocks';
for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.md')).slice(0,3)){
  const t=fs.readFileSync(dir+'/'+f,'utf8');
  console.log('=== '+f+' bytes='+Buffer.byteLength(t));
  console.log(t.split('\n').slice(0,18).join('\n'));
}
const counts={structured:0,plainBullet:0,other:0};
for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.md'))){
  const t=fs.readFileSync(dir+'/'+f,'utf8');
  if(/- \[heat:\d+\]/.test(t))counts.structured++;
  else if(/^- /m.test(t))counts.plainBullet++;
  else counts.other++;
}
console.log('FORMAT',JSON.stringify(counts));
