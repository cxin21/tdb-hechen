import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const ids = ['hx-8d4a92c21eb6','hx-24dd0d92802f','hx-b5411c37ff4e','hx-8611d62e88ae','68e3d3143d08cd8b','4233a4b9e7169f24'];
for (const id of ['relationship:' + 'hx-8d4a92c21eb6','relationship:hx-24dd0d92802f','relationship:hx-b5411c37ff4e','relationship:hx-8611d62e88ae','relationship:68e3d3143d08cd8b','relationship:4233a4b9e7169f24']) {
  const r = db.prepare("select action a, count(*) c, min(at) f, max(at) l from soul_ledger where item_id = ? group by action order by c desc").all(id);
  console.log(id + ' :: ' + (r.length ? r.map(x => x.a + '=' + x.c + '[' + String(x.f).slice(5,16) + '..' + String(x.l).slice(5,16) + ']').join(' | ') : 'NO ROWS'));
}
const g = db.prepare("select item_id, action, count(*) c, min(at) f, max(at) l from soul_ledger where layer='relationship' group by item_id, action order by c desc limit 12").all();
console.log('TOP relationship (item,action,count):');
for (const r of g) console.log('  ' + r.item_id + ' ' + r.action + ' x' + r.c + ' [' + String(r.f).slice(11,19) + '..' + String(r.l).slice(11,19) + ']');
