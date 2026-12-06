const fs=require('node:fs');
const m=JSON.parse(fs.readFileSync('D:/TDB/td-agemem/.scratch/soul-fulltest/r33-matrix.json','utf8'));
const rows=m.rows||m.cases||m;
console.log('keys', Object.keys(m).join(','));
console.log('summary', JSON.stringify(m.summary||{}));
const arr=Array.isArray(rows)?rows:[];
for (const r of arr) console.log(r.id, r.status, '|', r.title, '|', String(r.evidence||'').slice(0,120));