
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const tabs = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%soul%' OR name LIKE '%trait%' OR name LIKE '%skill%' OR name LIKE '%label%' OR name LIKE '%tag%') ORDER BY name").all();
console.log('TABLES ' + JSON.stringify(tabs.map(t=>t.name)));
for (const t of tabs.map(x=>x.name)) {
  try { const c = db.prepare('SELECT COUNT(*) c FROM "' + t + '"').get(); console.log(t + ' rows=' + c.c); } catch (e) { console.log(t + ' ERR ' + e.message); }
}
db.close();
