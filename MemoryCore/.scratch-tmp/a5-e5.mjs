
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
const db = new DatabaseSync('D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db', { readOnly: true });
const rows = db.prepare("select item_id, before_hash, after_hash, before_json, after_json from soul_ledger where action='drift' limit 3").all();
console.log('drift rows sample:');
for (const r of rows) {
  console.log(' item', r.item_id);
  console.log('  before_json', String(r.before_json ?? '').slice(0, 160));
  console.log('  after_json ', String(r.after_json ?? '').slice(0, 160));
  console.log('  before_hash', r.before_hash, 'after_hash', r.after_hash, 'differ?', r.before_hash !== r.after_hash);
}
// count: drift rows where before_hash === after_hash (would mean the "from" was not actually different)
const same = db.prepare("select count(*) c from soul_ledger where action='drift' and before_hash = after_hash").get();
const tot = db.prepare("select count(*) c from soul_ledger where action='drift'").get();
console.log('drift total', tot.c, 'with before==after', same.c);
// distinct axis coverage in drift before_json
const axes = db.prepare("select before_json from soul_ledger where action='drift'").all();
const seen = new Map();
for (const a of axes) { const m = /axis (\w+)/.exec(String(a.before_json ?? '')); if (m) seen.set(m[1], (seen.get(m[1]) ?? 0) + 1); }
console.log('drift axis distribution', JSON.stringify([...seen]));
db.close();
