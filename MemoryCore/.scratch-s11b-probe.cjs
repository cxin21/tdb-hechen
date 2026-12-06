
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/td-agemem/.scratch/soul-fulltest/harness-vectors.db', { readOnly: true });
const all = (s, ...p) => db.prepare(s).all(...p);
const ids = ['relationship:hx-23a8c9102e90','relationship:hx-501fdf1d25a5','relationship:hx-5c4ad4911c38','relationship:hx-b509db700674','relationship:hx-bfac3da2209b'];
for (const id of ids) {
  const acts = all('SELECT action, COUNT(*) n, MIN(at) a, MAX(at) b FROM soul_ledger WHERE item_id = ? GROUP BY action', id);
  console.log(id, JSON.stringify(acts));
}
console.log('--- persona relationship rows');
const rel = all("SELECT item_id, state, substr(COALESCE(meta_json,''),1,120) m FROM soul_persona WHERE layer='relationship'");
console.log('count', rel.length);
for (const r of rel) console.log(' ', r.item_id, r.state);
console.log('--- ledger action distribution');
console.log(JSON.stringify(all('SELECT action, COUNT(*) n FROM soul_ledger GROUP BY action')));
console.log('--- first ledger row overall');
console.log(JSON.stringify(all('SELECT at, action, item_id, trigger FROM soul_ledger ORDER BY at LIMIT 3')));
console.log('--- persona created_at range');
console.log(JSON.stringify(all('SELECT MIN(created_at) a, MAX(created_at) b, COUNT(*) n FROM soul_persona')));
