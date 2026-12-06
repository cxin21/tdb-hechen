
import { DatabaseSync } from "node:sqlite";
const p = process.argv[2];
const db = new DatabaseSync(p, { readOnly: true });
const q = (s,...a)=>db.prepare(s).all(...a);
console.log("== l1 rows ==");
for (const r of q("SELECT record_id, type, scene_name, session_id, timestamp_str, substr(content,1,110) c FROM l1_records ORDER BY timestamp_str LIMIT 200")) {
  console.log([r.record_id, r.type, r.scene_name, r.session_id, r.timestamp_str, JSON.stringify(r.c)].join(" | "));
}
console.log("== tables with vec ==");
console.log(q("SELECT name FROM sqlite_master WHERE name LIKE '%vec%'").map(r=>r.name).join(","));
