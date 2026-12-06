import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (s) => { try { return db.prepare(s).all() } catch (e) { return [{ ERR: String(e).slice(0,150) }] } };
console.log(JSON.stringify({
 live: q("select count(*) c, sum(case when state='active' then 1 else 0 end) act from soul_persona where layer='relationship' and meta_json not like '%validTo%'"),
 liveObj: q("select coalesce(json_extract(meta_json,'$.object'),'(none)') obj, count(*) c from soul_persona where layer='relationship' and meta_json not like '%validTo%' group by 1 order by c desc"),
 states: q("select state, count(*) c from soul_persona where layer='relationship' and meta_json not like '%validTo%' group by 1"),
}, null, 1));
