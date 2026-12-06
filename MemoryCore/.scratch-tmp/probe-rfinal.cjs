const fs=require('fs');
const j=JSON.parse(fs.readFileSync('D:/TDB/td-agemem/.scratch/soul-fulltest/r41-h2.json','utf8'));
console.log('final:', JSON.stringify(j.final).slice(0,300));
console.log('a4:', JSON.stringify(j.a4).slice(0,200));
