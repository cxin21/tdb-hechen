const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db', { readOnly: true });
const cols = db.prepare("PRAGMA table_info(soul_persona)").all().map(c => c.name);
console.log('cols:', cols.join(','));
for (const r of db.prepare("SELECT item_id, layer, state, last_evidence_at, updated_at, valid_to, weight FROM soul_persona WHERE last_evidence_at < '2026-11-01' AND state='active' AND (valid_to IS NULL OR valid_to='')").all()) {
  console.log([r.item_id, r.layer, r.last_evidence_at, r.updated_at, r.weight].join(' | '));
}
console.log('--- active rows ordered by last_evidence_at desc, top 6 ---');
for (const r of db.prepare("SELECT item_id, layer, last_evidence_at, updated_at FROM soul_persona WHERE state='active' ORDER BY last_evidence_at DESC LIMIT 6").all()) console.log([r.item_id, r.layer, r.last_evidence_at, r.updated_at].join(' | '));
db.close();