
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const cols = (t) => db.prepare('PRAGMA table_info("' + t + '")').all().map(c=>c.name);
console.log('skills cols: ' + cols('skills').join(','));
console.log('soul_trait_label cols: ' + cols('soul_trait_label').join(','));
console.log('soul_skills? ' + JSON.stringify(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE '%skill%' AND type='table'").all().map(x=>x.name)));
// skills growth by day
try {
  const g = db.prepare("SELECT substr(COALESCE(created_at, first_seen_at, ''),1,10) d, COUNT(*) c FROM skills GROUP BY d ORDER BY d DESC LIMIT 12").all();
  console.log('skills by day: ' + JSON.stringify(g));
} catch(e) { console.log('skills by day ERR ' + e.message); }
try {
  const t = db.prepare("SELECT * FROM soul_trait_label LIMIT 3").all();
  console.log('label sample: ' + JSON.stringify(t));
} catch(e) { console.log('label ERR ' + e.message); }
db.close();
