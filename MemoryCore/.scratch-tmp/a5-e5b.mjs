
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db', { readOnly: true });
const rows = db.prepare("select item_id, action, before_hash, after_hash, before_json, reason from soul_ledger where action='drift' limit 3").all();
for (const r of rows) console.log(JSON.stringify({ item: r.item_id, before_hash: String(r.before_hash).slice(0,12), after_hash: String(r.after_hash).slice(0,12), differ: r.before_hash !== r.after_hash, reason: String(r.reason).slice(0,60), before_json: String(r.before_json ?? '').slice(0,90) }));
const same = db.prepare("select count(*) c from soul_ledger where action='drift' and before_hash = after_hash").get().c;
const nullb = db.prepare("select count(*) c from soul_ledger where action='drift' and coalesce(before_hash,'')=''").get().c;
const tot = db.prepare("select count(*) c from soul_ledger where action='drift'").get().c;
console.log('drift total', tot, 'before==after', same, 'before null/empty', nullb);
const axes = db.prepare("select item_id from soul_ledger where action='drift'").all();
const m = new Map();
for (const a of axes) { const k = /(warmth|agency|rigor|openness|stability|boundary)/.exec(String(a.item_id)); if (k) m.set(k[1], (m.get(k[1]) ?? 0) + 1); }
console.log('drift axis distribution', JSON.stringify([...m]));
db.close();
