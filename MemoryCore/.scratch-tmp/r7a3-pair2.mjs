
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require=createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec=require("sqlite-vec");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true,allowExtension:true});
sqliteVec.load(db);
const q=(s,...p)=>db.prepare(s).all(...p);
const A="m_1794284660134_58cc914d", B="m_1794199399896_f39839c8";
for(const id of [A,B]){
  console.log("ROW",JSON.stringify(q("SELECT record_id,session_key,created_time,updated_time FROM l1_records WHERE record_id=?",id)[0]));
  console.log(" VEC",q("SELECT record_id FROM l1_vec WHERE record_id=?",id).length);
  console.log(" ARCHIVE",q("SELECT record_id,reason,archived_at FROM l1_archive WHERE record_id=?",id).length);
  const links=q("SELECT source_id,target_id,type,strength FROM l1_links WHERE source_id=? OR target_id=?",id,id);
  console.log(" LINKS",links.length,JSON.stringify(links.slice(0,3)));
}
console.log("REASONS",JSON.stringify(q("SELECT reason,count(*) c FROM l1_archive GROUP BY reason")));
console.log("OTHER_REASONS",JSON.stringify(q("SELECT reason,count(*) c FROM l1_archive WHERE reason NOT LIKE 'dedup%' GROUP BY reason")));
db.close();
