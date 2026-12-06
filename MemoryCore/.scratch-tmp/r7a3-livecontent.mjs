
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const pairs=[["m_1794270526207_f3b26ae7","m_1794271634617_29f21ac1"],["m_1794279683980_33d5cc4a","m_1794280712898_3b5355dd"],["m_1794270526079_e51d6f73","m_1794273636487_6353ca6b"]];
for(const [a,b] of pairs){
  for(const id of [a,b]){
    const r=db.prepare("SELECT record_id,session_id,created_time,type,priority,content,valid_end FROM l1_records WHERE record_id=?").get(id);
    console.log("---",id,r.session_id, r.created_time, r.type, "ve="+JSON.stringify(r.valid_end));
    console.log(r.content);
  }
}
db.close();
