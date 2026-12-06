const fs = require('node:fs');
const c = JSON.parse(fs.readFileSync('D:/TDB/td-agemem/MemoryCore/scripts/fixtures/soul-fulltest-corpus.json','utf8'));
const kws = ['答应过自己','负责','在做','喜欢','反感','叫我','叫我','我是','习惯','风格','以前','老家','孩子','老婆','入职','年','擅长','不擅长','讨厌','项目','下一步','打算','想'];
const byUser = new Map();
for (const s of c.sessions) for (const t of (s.turns||[])) {
  if (t.role !== 'user') continue;
  const uid = t.userId || '(none)';
  if (!byUser.has(uid)) byUser.set(uid, []);
  byUser.get(uid).push(t.text);
}
for (const [u, texts] of byUser) {
  const hits = {};
  for (const t of texts) for (const k of kws) if (t.includes(k)) hits[k] = (hits[k]||0)+1;
  console.log(u, 'turns', texts.length, JSON.stringify(hits));
}
