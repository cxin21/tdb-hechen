
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/td-agemem/.scratch/soul-fulltest/harness-vectors.db', { readOnly: true });
const all = (s, ...p) => db.prepare(s).all(...p);
const ids = ['relationship:hx-23a8c9102e90','relationship:hx-bfac3da2209b'];
for (const id of ids) {
  console.log('==', id);
  for (const r of all('SELECT at, action, reason FROM soul_ledger WHERE item_id = ? AND action IN (\'drift\',\'revive\',\'freeze\',\'merge\',\'invalidate\',\'update\') ORDER BY at', id)) {
    console.log('  ', r.at, r.action, String(r.reason ?? '').slice(0, 110));
  }
}
// what does persona say about the surviving 11 vs ledger ids
const ledIds = all("SELECT DISTINCT item_id FROM soul_ledger WHERE layer='relationship' AND item_id NOT LIKE 'trait:%'");
const perIds = new Set(all("SELECT item_id FROM soul_persona WHERE layer='relationship'").map(r=>r.item_id));
console.log('ledger relationship ids', ledIds.length, 'persona', perIds.size);
console.log('ledger-only', ledIds.filter(r=>!perIds.has(r.item_id)).map(r=>r.item_id));
console.log('persona-only', [...perIds].filter(i=>!ledIds.some(l=>l.item_id===i)));
