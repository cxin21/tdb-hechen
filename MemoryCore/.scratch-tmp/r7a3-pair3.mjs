
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const all=(s,...p)=>db.prepare(s).all(...p);
const ids=["m_1793783750552_68b4089e","m_1794257336173_02d744fe"];
for(const id of ids){
  const r=db.prepare("SELECT record_id,session_id,created_time,updated_time,source_message_ids,type,scene_name,content FROM l1_records WHERE record_id=?").get(id);
  console.log("ROW",JSON.stringify(r));
  const edges=all("SELECT source_id,target_id,type,strength FROM l1_links WHERE source_id=? OR target_id=?",id,id);
  console.log("EDGES",id,JSON.stringify(edges.map(e=>[e.source_id.slice(0,26),e.target_id.slice(0,26),e.type,Number(e.strength).toFixed(3)])));
}
console.log("ARCH",JSON.stringify(all("SELECT record_id,reason,archived_at FROM l1_archive WHERE record_id IN ('m_1793783750552_68b4089e','m_1794257336173_02d744fe')")));
db.close();
