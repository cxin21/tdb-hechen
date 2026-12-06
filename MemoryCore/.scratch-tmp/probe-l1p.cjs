const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/td-agemem/.scratch/soul-fulltest/r37-db2.db', { readOnly: true });
const cols = db.prepare("PRAGMA table_info(l1_records)").all().map(c=>c.name);
console.log('cols', cols.join(','));
for (const k of ['p_b2108fc77457','p_637d15b09ae3','p_05bae337cad7','p_2abc2b6e29fe']) {
  const rows = db.prepare("select record_id, user_id, role_in_record, substr(content,1,40) c from l1_records r where exists (select 1 from json_each(r.person_keys_json) where value = ?) limit 5").all(k);
  console.log(k, rows.length, JSON.stringify(rows).slice(0,400));
}
console.log(JSON.stringify(db.prepare("select count(*) c from l1_records").all()));
