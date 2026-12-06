import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (s) => { try { return db.prepare(s).all() } catch (e) { return [{ ERR: String(e).slice(0,150) }] } };
const rows = q("select item_id, state, weight, last_evidence_at, meta_json, substr(text,1,40) t from soul_persona where layer='relationship' and meta_json not like '%validTo%' order by weight desc");
console.log(JSON.stringify(rows, null, 1));
