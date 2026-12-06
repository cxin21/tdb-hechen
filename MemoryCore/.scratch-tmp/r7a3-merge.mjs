
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const all=(s,...p)=>db.prepare(s).all(...p);
console.log("BY_MONTH",JSON.stringify(all(`SELECT substr(l.created_at,1,10) d,count(*) c FROM l1_links l JOIN l1_records r ON r.record_id=l.target_id WHERE l.type='similar' AND l.strength=1 AND (r.valid_end IS NULL OR r.valid_end='') GROUP BY d ORDER BY d`)));
console.log("NEWSRC_ALIVE",JSON.stringify(all(`SELECT count(*) c FROM l1_links l JOIN l1_records s ON s.record_id=l.source_id JOIN l1_records t ON t.record_id=l.target_id WHERE l.type='similar' AND l.strength=1 AND (s.valid_end IS NULL OR s.valid_end='') AND (t.valid_end IS NULL OR t.valid_end='')`)));
const rows=all(`SELECT l.source_id,l.target_id,l.created_at,s.created_time sc,s.content c, s.type st,t.content tc,t.type tt FROM l1_links l JOIN l1_records s ON s.record_id=l.source_id JOIN l1_records t ON t.record_id=l.target_id WHERE l.type='similar' AND l.strength=1 AND (s.valid_end IS NULL OR s.valid_end='') AND (t.valid_end IS NULL OR t.valid_end='') ORDER BY l.created_at DESC LIMIT 4`);
for(const r of rows){console.log("PAIR",r.created_at,r.st,"|",String(r.c).slice(0,110).replace(/\s+/g," "),"||",r.tt,"|",String(r.tc).slice(0,110).replace(/\s+/g," "));}
console.log("ARCH_TARGETED",JSON.stringify(all(`SELECT count(*) c FROM l1_links l JOIN l1_archive a ON a.record_id=l.target_id WHERE l.type='similar' AND l.strength=1`)));
db.close();
