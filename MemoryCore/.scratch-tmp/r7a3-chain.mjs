
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const req = createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec = req("sqlite-vec");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true, allowExtension: true });
sqliteVec.load(db);
const arc = new Set(db.prepare("SELECT record_id FROM l1_archive").all().map(r=>r.record_id));
const vecIds = new Set(db.prepare("SELECT record_id FROM l1_vec").all().map(r=>r.record_id));
const recIds = new Set(db.prepare("SELECT record_id FROM l1_records").all().map(r=>r.record_id));
let arcInVec=0, arcInRec=0; for(const id of arc){ if(vecIds.has(id)) arcInVec++; if(recIds.has(id)) arcInRec++; }
let vecNoRec=0; for(const id of vecIds) if(!recIds.has(id)) vecNoRec++;
console.log("ARCHIVE",arc.size,"ARC_IN_VEC",arcInVec,"ARC_IN_REC",arcInRec,"VEC_ROWS",vecIds.size,"VEC_NO_REC",vecNoRec);
const t="m_1792798268471_24cffe8a";
const rows=db.prepare("SELECT record_id,created_time,valid_end,length(content) len FROM l1_records WHERE record_id=?").get(t);
console.log("SHARED_TARGET_ROW",JSON.stringify(rows),"IN_ARCHIVE",arc.has(t));
const chain=db.prepare("SELECT l.source_id, r.created_time, r.valid_end, substr(r.content,1,45) txt FROM l1_links l JOIN l1_records r ON r.record_id=l.source_id WHERE l.target_id=? AND l.type='similar' AND l.strength=1 ORDER BY r.created_time").all(t);
for(const c of chain) console.log("  SRC",JSON.stringify(c));
// live rows created 2026-11-10 with zero similar edges
const noEdge=db.prepare("SELECT COUNT(*) c FROM l1_records r WHERE (r.valid_end IS NULL OR r.valid_end='') AND r.created_time LIKE '2026-11-10%' AND NOT EXISTS (SELECT 1 FROM l1_links l WHERE (l.source_id=r.record_id OR l.target_id=r.record_id) AND l.type='similar')").get();
const liveNov10=db.prepare("SELECT COUNT(*) c FROM l1_records WHERE (valid_end IS NULL OR valid_end='') AND created_time LIKE '2026-11-10%'").get();
console.log("LIVE_NOV10",JSON.stringify(liveNov10),"NO_SIMILAR_EDGE",JSON.stringify(noEdge));
