
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const all=(s,...p)=>db.prepare(s).all(...p);
const now=Date.now();
const iso=(ms)=>new Date(ms).toISOString();
console.log("NOW",iso(now));
for(const d of [7,14,30,45]){
  const cut=iso(now-d*86400000);
  console.log("older_than_"+d+"d", JSON.stringify(all("SELECT count(*) c FROM l1_records WHERE created_time < ?",cut)));
}
console.log("OLDEST",JSON.stringify(all("SELECT record_id,created_time,substr(content,1,60) c FROM l1_records ORDER BY created_time ASC LIMIT 3")));
console.log("ARCHIVED_OLDEST",JSON.stringify(all("SELECT record_id,archived_at,reason FROM l1_archive ORDER BY archived_at ASC LIMIT 3")));
// forgetting-related tables?
console.log("TABLES",JSON.stringify(all("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%forget%' OR name LIKE '%persona%' OR name LIKE '%episode%' OR name LIKE '%trait%') ORDER BY name").map(r=>r.name)));
db.close();
