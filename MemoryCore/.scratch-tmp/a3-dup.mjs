import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const cols = (t) => db.prepare("select name from pragma_table_info(?)").all(t).map(r => r.name);
console.log('l1_records cols: ' + cols('l1_records').join(','));
console.log('l1_archive cols: ' + cols('l1_archive').join(','));
const txt = cols('l1_records').includes('content') ? 'content' : (cols('l1_records').includes('summary') ? 'summary' : null);
console.log('TXT_COL=' + txt);
if (txt) {
  const a = db.prepare("select count(*) g, sum(c) rows from (select count(*) c from l1_records group by team_id, type, trim(" + txt + ") having count(*) > 1)").all();
  const b = db.prepare("select count(*) g, sum(c) rows, max(c) mx from (select count(*) c from l1_records group by team_id, type, trim(" + txt + ") having count(*) > 1)").all();
  console.log('l1_records dupGroups=' + JSON.stringify(a) + ' detail=' + JSON.stringify(b));
  const c = db.prepare("select " + txt + " t, count(*) c from l1_records group by team_id, type, trim(" + txt + ") having count(*) > 3 order by c desc limit 5").all();
  console.log('TOP dup: ' + JSON.stringify(c.map(x => ({ c: x.c, t: String(x.t).slice(0, 60) }))));
}
const archTxt = cols('l1_archive').includes('content') ? 'content' : 'summary';
console.log('ARCH_TXT=' + archTxt);
try {
  const d = db.prepare("select count(*) g, sum(c) rows, max(c) mx from (select count(*) c from l1_archive group by team_id, type, trim(" + archTxt + ") having count(*) > 1)").all();
  console.log('l1_archive dup=' + JSON.stringify(d));
  console.log('l1_archive total=' + JSON.stringify(db.prepare("select count(*) c from l1_archive").all()));
} catch (e) { console.log('ARCH ERR ' + String(e).slice(0,120)); }
