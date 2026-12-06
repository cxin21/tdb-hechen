
import { DatabaseSync } from "node:sqlite";
const p = process.argv[2];
const db = new DatabaseSync(p, { readOnly: true });
const rows = db.prepare("SELECT type,name FROM sqlite_master WHERE type IN ('table','view') ORDER BY name").all();
console.log("TABLES", rows.map(r=>r.name).join(","));
for (const t of ["l1_records","l1_vectors","memory_l1","facts","scene_blocks","soul_person_relation","l1_archive"]) {
  try {
    const cols = db.prepare(`PRAGMA table_info(${t})`).all();
    if (cols.length) console.log("SCHEMA", t, cols.map(c=>c.name+":"+c.type).join(","));
  } catch(e) { console.log("ERR", t, e.message); }
}
