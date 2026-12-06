
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/td-agemem/.scratch/soul-fulltest/harness-vectors.db', { readOnly: true });
const all = (s, ...p) => db.prepare(s).all(...p);
console.log('ledger cols', all("PRAGMA table_info(soul_ledger)").map(c=>c.name).join(','));
const id = 'relationship:hx-23a8c9102e90';
console.log(JSON.stringify(all('SELECT * FROM soul_ledger WHERE item_id = ? AND action = \'admit\' ORDER BY at LIMIT 2', id), null, 1).slice(0, 1200));
const per = all('SELECT item_id, layer, substr(text,1,60) t FROM soul_persona');
console.log('persona n', per.length);
for (const p of per) console.log('  ', p.item_id, '|', p.t);
