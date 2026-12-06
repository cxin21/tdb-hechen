const fs = require('node:fs');
const c = JSON.parse(fs.readFileSync('D:/TDB/td-agemem/MemoryCore/scripts/fixtures/soul-fulltest-corpus.json','utf8'));
for (const s of c.sessions) if (['S9','S13','S5'].includes(s.scene)) console.log(s.scene, s.sessionKey, s.startAt, JSON.stringify((s.turns||[]).map(t=>t.role+':'+(t.userId||'-')+':'+t.text.slice(0,28))).slice(0,600));
