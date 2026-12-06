const fs=require('fs');
const s=fs.readFileSync('D:/TDB/td-agemem/MemoryCore/src/core/soul/emotion.ts','utf8');
const lines=s.split('\n');
for (let i=1495;i<=1505;i++){ const t=lines[i-1]??''; console.log(i, JSON.stringify(t.slice(-6)), 'CR'+(t.endsWith('\r')?1:0), JSON.stringify(t.slice(0,60))); }
