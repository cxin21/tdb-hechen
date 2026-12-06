
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('D:/TDB/td-agemem/.scratch/soul-fulltest/harness-vectors.db', { readOnly: true });
const all = (s, ...p) => db.prepare(s).all(...p);
const perIds = new Set(all('SELECT item_id FROM soul_persona').map(r => r.item_id));
const eh = all("SELECT item_id, action, COUNT(*) n, MIN(at) a, MAX(at) b FROM soul_ledger WHERE gates_json LIKE '%episode_history%' GROUP BY item_id, action");
for (const r of eh) if (!perIds.has(r.item_id)) console.log('MISSING', r.item_id, r.action, r.n, r.a, '->', r.b);
// count how many episode_history ids total
const ids = new Set(eh.map(r=>r.item_id));
console.log('episode_history distinct ids', ids.size, 'missing', [...ids].filter(i=>!perIds.has(i)).length);
// all distinct ledger ids missing from persona, regardless of gate
const missing = all("SELECT DISTINCT l.item_id FROM soul_ledger l LEFT JOIN soul_persona p ON p.item_id=l.item_id WHERE p.item_id IS NULL AND l.item_id NOT LIKE 'trait:%' AND l.item_id NOT LIKE 'cand:%'");
console.log('all missing', missing.length, missing.map(r=>r.item_id));
