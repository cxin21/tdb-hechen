
import { DatabaseSync } from "node:sqlite";
const p = process.argv[2];
const db = new DatabaseSync(p, { readOnly: true });
const q = (s,...a)=>db.prepare(s).all(...a);
console.log("== L1 counts ==");
console.log(JSON.stringify(q("SELECT COUNT(*) n FROM l1_records")));
console.log(JSON.stringify(q("SELECT COUNT(*) n FROM l1_archive")));
console.log(JSON.stringify(q("SELECT COUNT(*) n FROM l1_links")));
console.log("== L1 by session (top 15) ==");
for (const r of q("SELECT session_id, COUNT(*) n FROM l1_records GROUP BY session_id ORDER BY n DESC LIMIT 15")) console.log(r.session_id, r.n);
console.log("== relation status/valid_to matrix ==");
for (const r of q("SELECT status, tense, CASE WHEN valid_to IS NULL THEN 'null' ELSE 'set' END vt, COUNT(*) n FROM soul_person_relation GROUP BY 1,2,3")) console.log(JSON.stringify(r));
console.log("== relation total ==");
console.log(JSON.stringify(q("SELECT COUNT(*) n FROM soul_person_relation")));
console.log("== scene blocks? ==");
try { console.log(JSON.stringify(q("SELECT COUNT(*) n FROM scene_blocks"))); } catch(e){ console.log("no scene_blocks table"); }
console.log("== soul_persona ==");
for (const r of q("SELECT key, LENGTH(value) len, substr(value,1,50) head FROM soul_persona LIMIT 40")) console.log(JSON.stringify(r));
