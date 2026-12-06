
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (s, ...p) => db.prepare(s).all(...p);
const q1 = (s, ...p) => db.prepare(s).get(...p);

const tables = q("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").map(r => r.name);
console.log('=== TABLES (' + tables.length + ') ===');
console.log(tables.join(', '));

const want = ['l1_records','l1_archive','soul_ledger','soul_person_relation','soul_person','soul_episode','soul_episodes','soul_person_state','soul_event','l0_records','soul_fact'];
for (const t of want) {
  if (!tables.includes(t)) { console.log('\n--- ' + t + ': MISSING'); continue; }
  const cols = q('PRAGMA table_info(' + t + ')').map(c => c.name + ':' + c.type);
  const n = q1('SELECT COUNT(*) c FROM ' + t).c;
  console.log('\n--- ' + t + ' rows=' + n);
  console.log(cols.join(' | '));
}
