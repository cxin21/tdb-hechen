const fs=require('node:fs');const c=JSON.parse(fs.readFileSync('D:/TDB/td-agemem/MemoryCore/scripts/fixtures/soul-fulltest-corpus.json','utf8'));
console.log(JSON.stringify(c.persons,null,1));
const all=new Set();
for(const s of c.sessions) for(const t of (s.turns||[])) { if((t.text||'').includes('砚舟')) all.add(s.sessionKey+' '+t.role+' | '+t.text.slice(0,60)); }
console.log('砚舟 occurrences:', [...all].join('\n'));