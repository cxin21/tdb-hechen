
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const rows=db.prepare(`SELECT s.record_id sid,s.created_time cs,t.record_id tid,t.created_time ct,s.source_message_ids sm,substr(s.content,1,60) sn,t.content tc,s.content sc FROM l1_links l JOIN l1_records s ON s.record_id=l.source_id JOIN l1_records t ON t.record_id=l.target_id WHERE l.type='similar' AND l.strength=1 AND (s.valid_end IS NULL OR s.valid_end='') AND (t.valid_end IS NULL OR t.valid_end='') AND COALESCE(s.source_message_ids,'')!='' AND s.source_message_ids=t.source_message_ids`).all();
const eq=(a,b)=>String(a).replace(/\s+/g,"")===String(b).replace(/\s+/g,"");
for(const r of rows) if(eq(r.sc,r.tc)) console.log("IDENT",r.sid,r.cs,"|",r.tid,r.ct,"| msg",r.sm,"|",String(r.sn).replace(/\s+/g," "));
db.close();
