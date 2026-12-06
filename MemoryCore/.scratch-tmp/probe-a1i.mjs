const { DatabaseSync } = await import("node:sqlite");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q = (s, ...a) => db.prepare(s).all(...a);
console.log("=== 账本按小时（11-20）");
for (const r of q("SELECT substr(at,1,13) h, layer, action, COUNT(*) n FROM soul_ledger WHERE at >= '2026-11-20' GROUP BY h, layer, action ORDER BY h DESC LIMIT 24")) console.log(JSON.stringify(r));
console.log("=== soul_episodes 最近");
for (const r of q("SELECT MAX(at) m, COUNT(*) n FROM soul_episodes")) console.log(JSON.stringify(r));
console.log("=== self:hx 全量按日");
for (const r of q("SELECT substr(at,1,10) d, action, COUNT(*) n FROM soul_ledger WHERE item_id LIKE 'self:hx-%' GROUP BY d, action ORDER BY d DESC LIMIT 16")) console.log(JSON.stringify(r));
