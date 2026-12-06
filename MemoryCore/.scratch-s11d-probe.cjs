
const { DatabaseSync } = require('node:sqlite');
const ids = ['relationship:hx-23a8c9102e90','relationship:hx-501fdf1d25a5','relationship:hx-5c4ad4911c38','relationship:hx-b509db700674','relationship:hx-bfac3da2209b'];
for (const f of ['harness-vectors.db','harness-vectors-prev.db']) {
  const db = new DatabaseSync('D:/TDB/td-agemem/.scratch/soul-fulltest/' + f, { readOnly: true });
  const all = (s, ...p) => db.prepare(s).all(...p);
  console.log('==', f);
  console.log(' persona updated_at', JSON.stringify(all('SELECT MIN(updated_at) a, MAX(updated_at) b, COUNT(*) n FROM soul_persona')));
  console.log(' ledger at', JSON.stringify(all('SELECT MIN(at) a, MAX(at) b, COUNT(*) n FROM soul_ledger')));
  for (const id of ids) {
    const rows = all('SELECT item_id, layer, state, created_at, updated_at FROM soul_persona WHERE item_id = ?', id);
    console.log('  ', id, rows.length ? JSON.stringify(rows) : 'ABSENT');
  }
  db.close();
}
