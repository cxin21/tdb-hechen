const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/td-agemem/.scratch/soul-fulltest/r36-db2.db', { readOnly: true });
const rows = db.prepare("select layer, meta_json, text from soul_persona where layer='human'").all();
const byPerson = new Map();
for (const r of rows) {
  let meta = {};
  try { meta = JSON.parse(r.meta_json || '{}'); } catch (e) {}
  const key = (meta && meta.person && meta.person.key) || '(none)';
  const set = byPerson.get(key) || new Set();
  if (meta.profileField) set.add(meta.profileField);
  byPerson.set(key, set);
}
console.log('human rows', rows.length, 'persons', byPerson.size);
for (const [k, s] of byPerson) console.log(k, s.size, Array.from(s).join(','));
console.log('soul_person', db.prepare("select count(*) c from soul_person").all()[0].c);
