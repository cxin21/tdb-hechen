
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/td-agemem/.scratch/soul-fulltest/harness-vectors.db', { readOnly: true });
const all = (sql, ...p) => db.prepare(sql).all(...p);
const ids = ['relationship:hx-23a8c9102e90','relationship:hx-501fdf1d25a5','relationship:hx-5c4ad4911c38','relationship:hx-b509db700674','relationship:hx-bfac3da2209b'];
for (const id of ids) {
  const led = all('SELECT action, at, reason FROM soul_ledger WHERE item_id = ? ORDER BY at', id);
  const per = all('SELECT item_id, state, weight, valid_to FROM soul_persona WHERE item_id = ?', id);
  console.log('==', id, 'persona rows:', per.length);
  for (const l of led) console.log('   ledger', l.action, l.at, String(l.reason ?? '').slice(0, 60));
}
const tot = all("SELECT COUNT(*) n FROM soul_ledger");
const ids2 = all("SELECT COUNT(DISTINCT item_id) n FROM soul_ledger");
console.log('ledger rows', tot[0].n, 'distinct ids', ids2[0].n);
// how many orphan ids total, and their action mix
const orphan = all(`
  SELECT l.item_id AS id, COUNT(*) AS n, MIN(l.at) AS first_at, MAX(l.at) AS last_at
  FROM soul_ledger l
  LEFT JOIN soul_persona p ON p.item_id = l.item_id
  WHERE p.item_id IS NULL AND l.item_id NOT LIKE 'trait:%' AND l.item_id NOT LIKE 'cand:%'
  GROUP BY l.item_id`);
console.log('orphan ids', orphan.length);
for (const o of orphan) console.log('  ', o.id, 'rows', o.n, o.first_at, '->', o.last_at);
