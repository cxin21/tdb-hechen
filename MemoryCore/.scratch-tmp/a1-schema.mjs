import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'soul%' ORDER BY name").all();
console.log('SOUL TABLES:', tables.map(t=>t.name).join(','));
for (const t of tables) {
  try {
    const cols = db.prepare('PRAGMA table_info(' + t.name + ')').all();
    const cnt = db.prepare('SELECT COUNT(*) c FROM ' + t.name).get();
    console.log('---', t.name, 'rows=', cnt.c);
    console.log('   cols:', cols.map(c=>c.name+':'+c.type).join(', '));
  } catch(e) { console.log('ERR', t.name, e.message); }
}
