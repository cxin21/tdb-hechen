
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const all=(s,...p)=>db.prepare(s).all(...p);
const ids=["m_1793783750552_68b4089e","m_1794257336173_02d744fe","m_1794284660134_58cc914d","m_1794199399896_f39839c8"];
for(const id of ids){
  const r=db.prepare("SELECT record_id,created_time,updated_time,valid_start,valid_end,certainty,priority FROM l1_records WHERE record_id=?").get(id);
  console.log("R",JSON.stringify(r));
}
// how many rows have valid_end set at all
console.log("VE",JSON.stringify(all("SELECT sum(CASE WHEN valid_end IS NOT NULL AND valid_end<>'' THEN 1 ELSE 0 END) ve, count(*) c FROM l1_records")));
db.close();
