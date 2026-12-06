
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'soul_%'").all().map(r=>r.name);
console.log("soul tables: " + tables.join(", "));
for (const t of ["soul_persona","soul_persona_entries","soul_entries","soul_persona_layer"]) {
  if (!tables.includes(t)) continue;
  const cols = db.prepare("PRAGMA table_info(" + t + ")").all().map(c=>c.name);
  console.log("--- " + t + " cols: " + cols.join(","));
  const rows = db.prepare("SELECT * FROM " + t + " LIMIT 400").all();
  let hit = 0;
  for (const r of rows) {
    const s = JSON.stringify(r);
    if (/防着|先挡一下|多走一步/.test(s)) { hit++; if (hit <= 5) console.log("LEAK: " + s.slice(0,300)); }
  }
  console.log(t + " rows=" + rows.length + " leak=" + hit);
}
db.close();
