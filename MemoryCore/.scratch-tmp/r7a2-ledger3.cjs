
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q = (sql, ...p) => db.prepare(sql).all(...p);
console.log("--- mood_bias rows after 2026-11-20T09:00Z ---");
for (const r of q("SELECT at, entry_id, substr(reason,1,70) AS reason FROM soul_ledger WHERE gates_json LIKE '%mood_bias%' AND at >= '2026-11-20T09:00:00Z' ORDER BY at DESC")) console.log(r.at, "|", r.reason);
console.log("--- mood_gate rows ---");
for (const r of q("SELECT at, substr(gates_json,1,60) g, substr(reason,1,50) r FROM soul_ledger WHERE gates_json LIKE '%mood_gate%' ORDER BY at DESC LIMIT 12")) console.log(r.at, "|", r.g, "|", r.r);
console.log("--- any ledger rows in last 2h (all gates) ---");
for (const r of q("SELECT at, substr(gates_json,1,40) g FROM soul_ledger WHERE at >= '2026-11-20T13:00:00Z' ORDER BY at DESC LIMIT 15")) console.log(r.at, "|", r.g);
