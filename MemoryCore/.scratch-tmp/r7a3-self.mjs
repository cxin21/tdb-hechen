
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const self=db.prepare("SELECT type, COUNT(*) c FROM l1_links WHERE source_id=target_id GROUP BY type").all();
console.log("SELF_LOOPS_BY_TYPE",JSON.stringify(self));
const byDay=db.prepare("SELECT substr(created_at,1,10) d, COUNT(*) c FROM l1_links WHERE source_id=target_id GROUP BY d ORDER BY d").all();
console.log("SELF_LOOPS_BY_DAY",JSON.stringify(byDay));
const t1=db.prepare("SELECT source_id,type,strength,created_at FROM l1_links WHERE source_id=target_id ORDER BY created_at DESC LIMIT 3").all();
for(const r of t1) console.log("SAMPLE",JSON.stringify(r));
const tot=db.prepare("SELECT COUNT(*) c FROM l1_links").get(); console.log("TOTAL_LINKS",tot.c);
// also check duplicates in l1_links same triple
const dup=db.prepare("SELECT source_id,target_id,type,COUNT(*) c FROM l1_links GROUP BY source_id,target_id,type HAVING c>1 LIMIT 3").all();
console.log("DUP_TRIPLES_SAMPLE",JSON.stringify(dup));
db.close();
