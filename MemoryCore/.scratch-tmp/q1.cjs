
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/data/vectors.db', { readOnly: true });
const q = (s) => { try { return db.prepare(s).all(); } catch (e) { return [{ err: String(e.message) }]; } };
const tables = q("select name from sqlite_master where type='table' and name like 'soul%' order by name").map(r=>r.name);
const out = { tables };
for (const t of tables) { out['n_'+t] = q('select count(*) c from "'+t+'"')[0].c; }
for (const t of tables) { out['cols_'+t] = q('pragma table_info("'+t+'")').map(c=>c.name).join(','); }
console.log(JSON.stringify(out,null,1));

