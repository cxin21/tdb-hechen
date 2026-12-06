
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const ids=["m_1794284660134_58cc914d","m_1794199399896_f39839c8","m_1794281792134_fe8667f3","m_1794117015796_f8d64778"];
for(const id of ids){
  const r=db.prepare("SELECT record_id,session_id,session_key,created_time,updated_time,metadata_json,source_message_ids,type,scene_name FROM l1_records WHERE record_id=?").get(id);
  console.log(id, JSON.stringify(r));
}
db.close();
