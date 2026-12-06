const fs=require('fs');
const j=JSON.parse(fs.readFileSync('D:/TDB/td-agemem/.scratch/soul-fulltest/41-case-matrix.json','utf8'));
for (const r of j.rows.filter(x=>['E2','E3','E5','B8','B9','B12','B6','B5'].includes(x.id))) console.log(r.id, r.status, '::', r.evidence);
console.log('SUMMARY', JSON.stringify(j.summary));