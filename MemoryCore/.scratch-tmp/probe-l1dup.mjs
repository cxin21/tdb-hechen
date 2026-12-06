import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
console.log("tables", db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name).join(","));
for (const t of ["l1_memory", "l1_vec", "l1_meta"]) {
  try { const n = db.prepare("SELECT count(*) c FROM " + t).get(); console.log(t, n.c); } catch (e) { console.log(t, "ERR", e.message); }
}
