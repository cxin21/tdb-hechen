
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q = (s,...a)=>db.prepare(s).all(...a);
const names = q("SELECT name FROM sqlite_master WHERE type='table'").map(r=>r.name);
console.log("VEC_TABLES", names.filter(n=>n.includes("vec")||n.startsWith("l1")||n.includes("scene")||n==="soul_person_relation").join(","));
console.log("L1_COUNT", JSON.stringify(q("SELECT COUNT(*) n FROM l1_records")));
console.log("REL_COUNT", JSON.stringify(q("SELECT COUNT(*) n FROM soul_person_relation")));
console.log("REL_MATRIX");
for (const r of q("SELECT status, tense, CASE WHEN valid_to IS NULL THEN 'null' ELSE 'set' END vt, COUNT(*) n FROM soul_person_relation GROUP BY 1,2,3")) console.log(JSON.stringify(r));
console.log("L1_SESSIONS");
for (const r of q("SELECT session_id, COUNT(*) n FROM l1_records GROUP BY session_id ORDER BY n DESC LIMIT 20")) console.log(JSON.stringify(r));
