import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (s) => { try { return db.prepare(s).all() } catch (e) { return [{ ERR: String(e).slice(0,150) }] } };
console.log(JSON.stringify({
 layer: q("select layer, count(*) total, sum(case when meta_json like '%validTo%' then 1 else 0 end) superseded, sum(case when valid_to is not null then 1 else 0 end) colSet from soul_persona group by layer order by total desc"),
 relLive: q("select count(*) total, sum(case when meta_json like '%validTo%' then 1 else 0 end) dead, sum(case when state='active' then 1 else 0 end) active from soul_persona where layer='relationship'"),
 ledConsolidate: q("select count(*) c from soul_ledger where gates_json like '%consolidate%'"),
 ledMerge: q("select count(*) c from soul_ledger where action='merge'"),
}, null, 1));
