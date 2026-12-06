import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const rows = db.prepare("select name from pragma_table_info('soul_ledger')").all().map(r => r.name);
console.log('COLS=' + rows.join(','));
const pick = rows.includes('detail_json') ? 'detail_json' : 'detail';
const ids = ['hx-8d4a92c21eb6','hx-24dd0d92802f','hx-b5411c37ff4e','hx-8611d62e88ae','68e3d3143d08cd8b','4233a4b9e7169f24'];
for (const id of ids) {
  const r = db.prepare("select action a, count(*) c, min(at) f, max(at) l from soul_ledger where " + pick + " like ? group by action order by c desc").all('%' + id + '%');
  console.log(id + ' :: ' + r.map(x => x.a + '=' + x.c + '[' + x.f + '..' + x.l + ']').join(' | '));
}
