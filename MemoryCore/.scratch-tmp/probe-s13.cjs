const fs = require('node:fs');
const c = JSON.parse(fs.readFileSync('D:/TDB/td-agemem/MemoryCore/scripts/fixtures/soul-fulltest-corpus.json','utf8'));
for (const s of c.sessions) if (['S13'].includes(s.scene)) {
  console.log('=== ' + s.scene + ' ' + s.sessionKey + ' ' + s.startAt);
  for (const t of s.turns) console.log('  ' + t.role + (t.userId? '/' + t.userId : '') + ': ' + t.text);
  console.log('  expect: ' + JSON.stringify(s.expect));
}
