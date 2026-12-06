
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const arc = db.prepare("SELECT record_id FROM l1_archive").all().map(r=>r.record_id);
const vecIds = new Set(db.prepare("SELECT record_id FROM l1_vec").all().map(r=>r.record_id));
const recIds = new Set(db.prepare("SELECT record_id FROM l1_records").all().map(r=>r.record_id));
let arcInVec=0, arcInRec=0;
for(const id of arc){ if(vecIds.has(id)) arcInVec++; if(recIds.has(id)) arcInRec++; }
let vecNoRec=0; for(const id of vecIds) if(!recIds.has(id)) vecNoRec++;
console.log(JSON.stringify({ARCHIVE:arc.length,ARC_IN_VEC:arcInVec,ARC_IN_RECORDS:arcInRec,VEC_ROWS:vecIds.size,VEC_WITHOUT_RECORD:vecNoRec}));
const t="m_1792016847133_fea472d5";
console.log("TARGET_IN_VEC",vecIds.has(t),"TARGET_IN_RECORDS",recIds.has(t));
const fts=db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'l1_fts%'").all().map(r=>r.name);
console.log("FTS_TABLES",JSON.stringify(fts));
try{ const hit=db.prepare("SELECT record_id FROM l1_fts WHERE l1_fts MATCH ? LIMIT 5").all("anchor-growth"); console.log("FTS_HIT",JSON.stringify(hit)); }catch(e){ console.log("FTS_ERR",String(e.message).slice(0,120)); }
