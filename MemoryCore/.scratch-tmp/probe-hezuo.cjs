const fs=require('node:fs');const c=JSON.parse(fs.readFileSync('D:/TDB/td-agemem/MemoryCore/scripts/fixtures/soul-fulltest-corpus.json','utf8'));
for(const s of c.sessions) for(const t of (s.turns||[])) if((t.text||'').includes('合作')) console.log(s.sessionKey, s.startAt, t.role, (t.userId||''), '|', t.text.slice(0,90));
const buf=fs.readFileSync('D:/TDB/td-agemem/MemoryCore/scripts/soul-fulltest-harness.mjs');let cr=0;for(const b of buf) if(b===13)cr++;
console.log('CR count', cr, 'bytes', buf.length);