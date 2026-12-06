const fs = require('node:fs');
const c = JSON.parse(fs.readFileSync('D:/TDB/td-agemem/MemoryCore/scripts/fixtures/soul-fulltest-corpus.json','utf8'));
const RULES = [
  ['role', /我是[^，。]{0,12}|我负责|刚接手|带出来|当师父|产品经理|入职|是我直属上级|唯一的/],
  ['style', /不必回长的|不必解释|别搞混|逐项|写成短句|别重新|直接用|别只说|先[^，。]{0,6}再|按[你我]说的/],
  ['focus', /这周|本周|今天|明天|下一步|进度|在跑|还剩|窗口|例会/],
  ['story', /上次|以前|去年|三月|那半年|第一次|当时|昨晚|入职到现在/],
  ['promise', /答应|说好|约好|一定|周五前|中午前|会先|会把/],
  ['handle', /叫我|称呼|直呼|回我|跟我说/],
  ['likes', /喜欢|宁可|偏好/],
  ['dislikes', /反感|受不了|别再回|不必再提/],
];
const byUser = new Map();
for (const s of c.sessions) for (const t of (s.turns||[])) if (t.role==='user') {
  const u = t.userId || 'none';
  if (!byUser.has(u)) byUser.set(u, []);
  byUser.get(u).push(t.text);
}
for (const [u, texts] of byUser) {
  const got = new Map();
  for (const t of texts) for (const [f, re] of RULES) { if (got.has(f)) continue; const m = re.exec(t); if (m) got.set(f, m[0]); }
  const nonFocus = [...got.keys()].filter(k=>k!=='focus');
  console.log(u.padEnd(20), 'all', got.size, Array.from(got.keys()).join(','), '| nonFocus', nonFocus.length);
}
