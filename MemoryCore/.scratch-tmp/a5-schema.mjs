import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db", { readOnly: true });
const tables = db.prepare("select name from sqlite_master where type='table' order by name").all();
console.log("tables", tables.map(t=>t.name).join(","));
for (const t of ["soul_persona_ledger","soul_snapshots","soul_trait_state"]) {
  try { console.log(t, "COLS", db.prepare("pragma table_info("+t+")").all().map(c=>c.name).join(",")); } catch(e){ console.log(t,"ERR",String(e)); }
}
db.close();
