const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/td-agemem/.scratch/soul-fulltest/r37-db2.db', { readOnly: true });
console.log('promises', JSON.stringify(db.prepare("select status, count(*) c from soul_promises group by status").all()));
console.log('relations', JSON.stringify(db.prepare("select pred, status, valid_to from soul_person_relation").all()));
const rows = db.prepare("select meta_json from soul_persona where layer='human'").all();
const byPerson = new Map();
for (const r of rows) { let m={}; try{m=JSON.parse(r.meta_json||'{}')}catch(e){} const k=(m.person&&m.person.key)||'?'; const s=byPerson.get(k)||new Set(); if(m.profileField) s.add(m.profileField); byPerson.set(k,s); }
console.log('human rows', rows.length);
for (const [k,s] of byPerson) console.log(' ', k, s.size, Array.from(s).join(','));
const relText = db.prepare("select text from soul_persona where layer='relationship'").all().map(r=>r.text).join(' / ');
for (const k of ['没做到','顶了回去','只回了话','后来补上']) console.log(k, relText.includes(k));
