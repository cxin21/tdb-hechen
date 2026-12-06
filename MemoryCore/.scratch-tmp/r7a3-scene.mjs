
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q = (s,...a)=>db.prepare(s).all(...a);
console.log("SCENE_NAMES", JSON.stringify(q("SELECT scene_name, COUNT(*) c FROM l1_records GROUP BY scene_name ORDER BY c DESC LIMIT 15")));
console.log("TYPES", JSON.stringify(q("SELECT type, COUNT(*) c FROM l1_records GROUP BY type ORDER BY c DESC LIMIT 15")));
console.log("TABLES", q("SELECT name FROM sqlite_master WHERE type IN ('table') ORDER BY name").map(r=>r.name).filter(n=>!n.includes("_vec")&&!n.includes("_fts")).join(","));
