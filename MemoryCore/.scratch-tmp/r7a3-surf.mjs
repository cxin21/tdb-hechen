
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const pairs=db.prepare(`SELECT s.record_id sid,s.content sc,t.record_id tid,t.content tc FROM l1_links l JOIN l1_records s ON s.record_id=l.source_id JOIN l1_records t ON t.record_id=l.target_id WHERE l.type='similar' AND l.strength=1 AND (s.valid_end IS NULL OR s.valid_end='') AND (t.valid_end IS NULL OR t.valid_end='')`).all();
const files=["D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.jsonl","D:/TDB/data/logs/recall/recall-journal-team-2k12lgb650-agt-2m7buribzz.1.jsonl"];
const blob=files.map(f=>fs.readFileSync(f,"utf8")).join("\n");
const key=(s)=>String(s).replace(/\s+/g," ").trim().slice(0,30);
let surfaced=0, bothSurfaced=0;
for(const p of pairs){ const a=blob.includes(key(p.sc)); const b=blob.includes(key(p.tc)); if(a||b)surfaced++; if(a&&b)bothSurfaced++; }
console.log("PAIRS",pairs.length,"ANY_SURFACED_IN_RECALL",surfaced,"BOTH_SURFACED",bothSurfaced);
// also: total l1 rows whose content key appears in recall journal (denominator)
const rows=db.prepare("SELECT content FROM l1_records WHERE valid_end IS NULL OR valid_end=''").all();
let allSurf=0; for(const r of rows) if(blob.includes(key(r.content))) allSurf++;
console.log("LIVE_ROWS",rows.length,"SURFACED",allSurf);
db.close();
