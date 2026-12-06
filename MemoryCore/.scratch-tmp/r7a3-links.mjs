
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q = (s,...a)=>db.prepare(s).all(...a);
console.log("L1_LINKS_COLS", q("PRAGMA table_info(l1_links)").map(c=>c.name).join(","));
const cols = q("PRAGMA table_info(l1_links)").map(c=>c.name);
const a = "m_1794284660134_58cc914d", b = "m_1794199399896_f39839c8";
for (const c of cols) {
  const rows = q(`SELECT * FROM l1_links WHERE "${c}" IN (?,?)`, a, b);
  if (rows.length) console.log("COL", c, "rows", rows.length, JSON.stringify(rows.slice(0,4)));
}
console.log("LINK_TYPE_DIST", JSON.stringify(q("SELECT * FROM l1_links LIMIT 2")));
