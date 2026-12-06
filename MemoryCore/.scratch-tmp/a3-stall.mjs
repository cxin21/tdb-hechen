import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (s) => { try { return db.prepare(s).all() } catch (e) { return [{ ERR: String(e).slice(0,150) }] } };
console.log(JSON.stringify({
 lastInvalidate: q("select max(at) t, count(*) c from soul_ledger where action='invalidate'"),
 lastConsolidate: q("select max(at) t, count(*) c from soul_ledger where gates_json like '%consolidate%'"),
 lastAdmit: q("select max(at) t, count(*) c from soul_ledger where action='admit'"),
 after: q("select action, count(*) c, max(at) t from soul_ledger where at > '2026-11-18T12:00:00' group by 1 order by c desc"),
}, null, 1));
