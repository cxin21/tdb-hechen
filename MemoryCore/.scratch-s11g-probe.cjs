
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/td-agemem/.scratch/soul-fulltest/harness-vectors.db', { readOnly: true });
const all = (s, ...p) => db.prepare(s).all(...p);
const perIds = new Set(all('SELECT item_id FROM soul_persona').map(r => r.item_id));
const eh = all("SELECT item_id, action, COUNT(*) n, MIN(at) a, MAX(at) b FROM soul_ledger WHERE gates_json LIKE '%episode_history%' GROUP BY item_id, action");
console.log('episode_history ledger groups:', eh.length);
for (const r of eh) console.log('  ', r.item_id, r.action, r.n, r.a, '->', r.b, perIds.has(r.item_id) ? 'IN_PERSONA' : 'MISSING');
console.log('--- lifecycle-gated ledger ids');
const lc = all("SELECT item_id, action, COUNT(*) n, MIN(at) a, MAX(at) b FROM soul_ledger WHERE gates_json LIKE '%lifecycle%' GROUP BY item_id, action");
for (const r of lc) console.log('  ', r.item_id, r.action, r.n, r.a, '->', r.b, perIds.has(r.item_id) ? 'IN_PERSONA' : 'MISSING');
