const fs = require('node:fs');
const c = JSON.parse(fs.readFileSync('D:/TDB/td-agemem/MemoryCore/scripts/fixtures/soul-fulltest-corpus.json','utf8'));
const RULES = [
  ['role', /我是[^，。]{0,14}|我负责|刚接手|带出来|当师父|产品经理|入职|是我直属上级|手下唯一/],
  ['style', /不必回长的|不必解释|别搞混|逐项|写成短句|别重新|直接用|别只说|先[^，。]{0,6}再|按[你我]说的/],
  ['likes', /喜欢|宁可|偏好/],
  ['focus', /这周|本周|今天|明天|下一步|进度|在跑|还剩|窗口|例会/],
  ['story', /上次|以前|去年|三月|那半年|第一次|当时|昨晚|入职到现在/],
  ['promise', /答应|说好|约好|一定|周五前|中午前|会先|会把/],
  ['handle', /叫我|称呼|直呼|回我|跟我说/],
  ['alias', /叫我[^，。]{0,10}/],
  ['dislikes', /反感|受不了|别再回|不必再提/],
];
const byUser = new Map();
for (const s of c.sessions) for (const t of (s.turns||[])) if (t.role==='user') {
  const u = t.userId || 'none';
  if (!byUser.has(u)) byUser.set(u, []);
  byUser.get(u).push(t.text);
}
const BANNED = /仍为|仍未|为\s*0\b|0\s*行|报错|异常退出|失败|过期|没修好|未修好|修不好|无产出|产出为\s*0|有缺陷|存在缺陷|有\s*bug|挂了|不生效|没生效/;
const all = [];
for (const [u, texts] of byUser) {
  const got = new Map();
  for (const t of texts) for (const [f, re] of RULES) { if (got.has(f)) continue; const m = re.exec(t); if (m && !BANNED.test(m[0])) got.set(f, m[0]); }
  all.push([u, got]);
}
all.sort((a,b)=>b[1].size-a[1].size);
for (const [u, got] of all) console.log(u.padEnd(20), got.size, [...got.keys()].join(','));
console.log('rich>=3:', all.filter(([,g])=>g.size>=3).length);
