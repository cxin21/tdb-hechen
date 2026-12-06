const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db', { readOnly: true });
const cutoff = '2026-11-01';
console.log('== slid_out & active & no valid_to (layer counts) ==');
for (const r of db.prepare("SELECT layer, COUNT(*) c FROM soul_persona WHERE last_evidence_at < ? AND state='active' AND (valid_to IS NULL OR valid_to='') GROUP BY layer").all(cutoff)) console.log(r.layer, r.c);
const acts = db.prepare("SELECT action, COUNT(*) c FROM soul_ledger GROUP BY action ORDER BY c DESC").all();
console.log('ledger:', acts.map(a => a.action + '=' + a.c).join(' '));
const rows = db.prepare("SELECT item_id, layer, valid_to, substr(text,1,30) t FROM soul_persona WHERE last_evidence_at < ? AND state='active' AND valid_to IS NOT NULL AND valid_to<>'' LIMIT 4").all(cutoff);
for (const r of rows) {
  console.log('ROW', r.item_id, r.layer, r.valid_to, r.t);
  const led = db.prepare("SELECT action, at, reason, gates_json FROM soul_ledger WHERE item_id = ? ORDER BY at DESC LIMIT 3").all(r.item_id);
  for (const l of led) console.log('   LED', l.action, l.at, String(l.reason).slice(0, 70), l.gates_json);
}
console.log('frozen:', JSON.stringify(db.prepare("SELECT COUNT(*) c FROM soul_persona WHERE state='frozen'").get()));
db.close();
