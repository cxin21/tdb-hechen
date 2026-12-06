import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const cols = t => db.prepare(`PRAGMA table_info(${t})`).all().map(c=>c.name);
const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'soul%' ORDER BY name`).all().map(r=>r.name);
console.log('TABLES', tables.join(','));
const T = ['team-2k12lgb650','usr-2m7b1144d9','agt-2m7buribzz'];
for (const t of tables) {
  const c = cols(t);
  const timeCol = ['at','ts','created_at','updated_at','last_at','run_at'].find(x=>c.includes(x));
  if (!timeCol) { console.log(t, '| no time col | cols=' + c.slice(0,8).join(',')); continue; }
  const hasTenant = c.includes('team_id');
  const row = hasTenant
    ? db.prepare(`SELECT COUNT(*) n, MAX(${timeCol}) mx FROM ${t} WHERE team_id=? AND user_id=? AND agent_id=?`).get(...T)
    : db.prepare(`SELECT COUNT(*) n, MAX(${timeCol}) mx FROM ${t}`).get();
  console.log(t, '|', timeCol, '| n=' + row.n, '| max=' + row.mx);
}
db.close();
