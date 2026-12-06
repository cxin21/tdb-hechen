const fs = require('node:fs');
const c = JSON.parse(fs.readFileSync('D:/TDB/td-agemem/MemoryCore/scripts/fixtures/soul-fulltest-corpus.json','utf8'));
const RULES = [
  [/我是|我负责|刚接手|带出来|当师父|产品经理|入职|做的是|干的是/u, 'role', (q)=>'身份：'+q.slice(0,28)],
  [/别重新|直接用|先说|别只说|逐项|控制[在到]|写成短句|按[你我的]|贴(?:进|到)|另存|分好/u, 'style', (q)=>'说话方式：'+q.slice(0,28)],
  [/喜欢|宁可|偏好/u, 'likes', (q)=>'喜欢：'+q.slice(0,28)],
  [/这周|本周|今天|明天|下一步|进度|在跑|还剩|窗口|例会/u, 'focus', (q)=>'近况：'+q.slice(0,28)],
  [/上次|以前|去年|三月|那半年|第一次|当时|昨晚/u, 'story', (q)=>'经历：'+q.slice(0,28)],
  [/答应|周五前|中午前|一定|说好|约好|会(?:先|把)/u, 'promise', (q)=>'约定：'+q.slice(0,28)],
  [/叫我|称呼|直呼|跟我说|回我/u, 'handle', (q)=>'相处：'+q.slice(0,28)],
  [/叫我|叫我做|叫我名字/u, 'alias', (q)=>'称呼：'+q.slice(0,24)],
];
const byUser = new Map();
for (const s of c.sessions) for (const t of (s.turns||[])) if (t.role==='user') {
  const u = t.userId || 'none';
  if (!byUser.has(u)) byUser.set(u, []);
  byUser.get(u).push(t.text);
}
for (const [u, texts] of byUser) {
  const got = new Map();
  for (const t of texts) for (const [re, f, tpl] of RULES) { if (got.has(f)) continue; if (re.test(t)) { const at = t.search(re); got.set(f, t.slice(Math.max(0,at-12), at+30)); } }
  console.log(u, got.size, Array.from(got.keys()).join(','));
}
