import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
console.log("auditCols", db.prepare("PRAGMA table_info(memory_audit)").all().map(r => r.name).join(","));
console.log("auditCount", db.prepare("SELECT count(*) c FROM memory_audit").get().c);
const rows = db.prepare("SELECT * FROM memory_audit ORDER BY rowid DESC LIMIT 3").all();
for (const r of rows) console.log(JSON.stringify(r).slice(0, 400));
