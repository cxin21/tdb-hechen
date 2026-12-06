const { DatabaseSync } = await import("node:sqlite");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q = (s, ...a) => db.prepare(s).all(...a);
console.log("last self update/admit");
for (const r of q("SELECT action, MAX(at) m, COUNT(*) n FROM soul_ledger WHERE item_id LIKE 'self:hx-%' AND at >= '2026-11-19' GROUP BY action")) console.log(JSON.stringify(r));
console.log("values active with valid_to");
for (const r of q("SELECT item_id, state, valid_to, substr(text,1,50) t FROM soul_persona WHERE layer='values' AND state='active' AND valid_to IS NOT NULL AND valid_to<>''")) console.log(JSON.stringify(r));
