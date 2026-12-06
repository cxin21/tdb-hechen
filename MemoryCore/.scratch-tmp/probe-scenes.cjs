const fs = require('node:fs');
const c = JSON.parse(fs.readFileSync('D:/TDB/td-agemem/MemoryCore/scripts/fixtures/soul-fulltest-corpus.json','utf8'));
for (const s of c.sessions) {
  const exp = s.expect || {};
  const users = new Set((s.turns||[]).filter(t=>t.role==='user').map(t=>t.userId||'(none)'));
  console.log(s.scene, s.sessionKey, (s.turns||[]).length, 'exp=' + JSON.stringify(exp).slice(0,160), 'users=' + Array.from(users).join(','));
}
