
const f = require('D:/TDB/td-agemem/MemoryCore/scripts/fixtures/soul-fulltest-corpus.json');
const want = new Set(['S6','S9','S10']);
for (const s of f.sessions) {
  if (!want.has(s.scene)) continue;
  console.log('=== ' + s.scene + ' ' + s.sessionKey + ' start=' + s.startAt + ' parts=' + JSON.stringify(s.participants));
  for (const t of s.turns) console.log('  [' + t.role + ' ' + (t.userId || '-') + '] ' + String(t.text).slice(0, 140));
}
