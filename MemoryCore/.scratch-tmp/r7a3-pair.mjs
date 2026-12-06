
import { DatabaseSync } from "node:sqlite";
import sqliteVec from "sqlite-vec";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true,allowExtension:true});
sqliteVec.load(db);
const A="m_1794284660134_58cc914d", B="m_1794199399896_f39839c8";
const q=(s,...p)=>db.prepare(s).all(...p);
for(const id of [A,B]){
  const r=q("SELECT record_id,length(content) len,session_key,created_time,updated_time,source_message_ids FROM l1_records WHERE record_id=?",id)[0];
  console.log("ROW",JSON.stringify(r));
  const v=q("SELECT record_id,length(embedding) blen FROM l1_vec WHERE record_id=?",id);
  console.log(" VEC",v.length);
  const arcs=q("SELECT record_id,reason,archived_at FROM l1_archive WHERE record_id=?",id);
  console.log(" ARCHIVE",arcs.length);
  const links=q("SELECT source_id,target_id,type,strength FROM l1_links WHERE source_id=? OR target_id=?",id,id);
  console.log(" LINKS",links.length, JSON.stringify(links.slice(0,3)));
}
// archive reasons overall + age of archived
console.log("REASONS",JSON.stringify(q("SELECT reason,count(*) c,min(archived_at) mn,max(archived_at) mx FROM l1_archive GROUP BY reason")));
console.log("AGE",JSON.stringify(q("SELECT min(created_time) mn,max(created_time) mx,count(*) c FROM l1_records")));
db.close();
