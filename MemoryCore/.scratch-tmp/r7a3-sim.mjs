
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const all=(s,...p)=>db.prepare(s).all(...p);
console.log("ALL_SIM1_BY_DATE",JSON.stringify(all(`SELECT substr(created_at,1,10) d,count(*) c FROM l1_links WHERE type='similar' AND strength=1 GROUP BY d ORDER BY d`)));
console.log("LINK_DATE_RANGE",JSON.stringify(all("SELECT type,min(created_at) a,max(created_at) b,count(*) c FROM l1_links GROUP BY type")));
const r=all("SELECT record_id,substr(content,1,60) t,valid_start,valid_end,created_time,updated_time,source_message_ids FROM l1_records WHERE record_id IN ('m_1794270526207_f3b26ae7','m_1794271634617_29f21ac1')");
console.log("PAIR_FIELDS",JSON.stringify(r));
db.close();
