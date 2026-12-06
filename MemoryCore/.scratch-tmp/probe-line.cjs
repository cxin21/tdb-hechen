const fs=require('fs');
for (const f of ['D:/TDB/td-agemem/MemoryCore/scripts/soul-fulltest-matrix.mjs']) {
  const b=fs.readFileSync(f); const s=b.toString('utf8');
  const cr=(s.match(/\r/g)||[]).length; const lf=(s.match(/\n/g)||[]).length;
  console.log(f.split('/').pop(), 'CR', cr, 'LF', lf);
}
const j=JSON.parse(fs.readFileSync('D:/TDB/td-agemem/.scratch/soul-fulltest/r41-h2.json','utf8'));
console.log('days field type', Array.isArray(j.days) ? 'array len '+j.days.length : typeof j.days, JSON.stringify(j.days).slice(0,120));
console.log('timeline last day', j.timeline.at(-1).day);
