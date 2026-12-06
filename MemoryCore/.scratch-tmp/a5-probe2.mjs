
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db', { readOnly: true });
const cols = db.prepare("select name from pragma_table_info('soul_person_relation')").all().map(r => r.name);
console.log('rel cols', cols.join(','));
const rows = db.prepare('select * from soul_person_relation').all();
console.log('B12 rels', rows.length);
for (const r of rows) console.log(' ', JSON.stringify({pred: r.predicate ?? r.pred, obj: r.object_person ?? r.obj ?? r.obj_key, status: r.status, valid_to: r.valid_to, valid_from: r.valid_from}));
// B12 spec: 断联人(S9) 档案行与边带 valid_to，现行查询不再返回
const s9 = db.prepare("select count(*) c from soul_persona where valid_to is not null and valid_to <> ''").get();
console.log('persona with valid_to', s9.c);
// B10 promises three states + promise_events
const pr = db.prepare('select status, count(*) c from soul_promises group by status').all();
const pe = db.prepare('select count(*) c from soul_promise_events').get();
console.log('B10 promises', JSON.stringify(pr), 'promise_events', pe.c);
db.close();
