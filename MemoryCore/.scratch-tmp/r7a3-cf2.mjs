
import { DatabaseSync } from "node:sqlite";
const { classifyContentCardinality } = await import("file:///D:/TDB/td-agemem/MemoryCore/src/core/record/cardinality.ts");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const rows=db.prepare(`SELECT l.target_id, s.content sc, t.valid_end tv, l.created_at la FROM l1_links l JOIN l1_records s ON s.record_id=l.source_id JOIN l1_records t ON t.record_id=l.target_id WHERE l.type='similar' AND l.strength=1`).all();
const byDay={};
for(const r of rows){ const d=String(r.la||"").slice(0,10); const dead=(r.tv!==null&&r.tv!==""); const b=byDay[d]||(byDay[d]={alive:0,dead:0}); b[dead?"dead":"alive"]++; }
const days=Object.keys(byDay).sort();
for(const d of days) if(d>="2026-10-25") console.log("DAY",d,"alive",byDay[d].alive,"dead",byDay[d].dead);
db.close();
