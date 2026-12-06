const fs = require('node:fs');
const c = JSON.parse(fs.readFileSync('D:/TDB/td-agemem/MemoryCore/scripts/fixtures/soul-fulltest-corpus.json','utf8'));
const byUser = new Map();
for (const s of c.sessions) for (const t of (s.turns||[])) {
  if (t.role !== 'user') continue;
  const uid = t.userId || '(none)';
  if (!byUser.has(uid)) byUser.set(uid, new Set());
  byUser.get(uid).add(t.text);
}
for (const [u, texts] of byUser) {
  console.log('=== ' + u + ' (' + texts.size + ')');
  let i = 0;
  for (const t of texts) { if (i++ >= 8) break; console.log('  ' + t.slice(0, 90)); }
}
