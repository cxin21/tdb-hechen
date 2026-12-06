
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const ids=["m_1794281541333_b2bd3bb9","m_1794281541333_d1d21df6","m_1794281997812_a9078a18","m_1792740783280_a9e7f42e","m_1794287282486_ac33853a","m_1793799992351_d4773028","m_1794248735121_cd5c73bb","m_1792613334977_5d395011","m_1792592090670_38a0b390"];
const q=db.prepare("SELECT record_id,type,created_time,updated_time,valid_start,valid_end,version,timestamp_str,timestamp_end,length(content) len FROM l1_records WHERE record_id=?");
for(const id of ids){ const r=q.get(id); console.log("ROW",JSON.stringify(r)); }
const arc=db.prepare("SELECT record_id,reason,archived_at FROM l1_archive WHERE record_id IN ("+ids.map(()=>"?").join(",")+")");
console.log("ARCHIVED",JSON.stringify(arc.all(...ids)));
const edges=db.prepare("SELECT source_id,target_id,type,strength,created_at FROM l1_links WHERE (source_id IN ("+ids.map(()=>"?").join(",")+") OR target_id IN ("+ids.map(()=>"?").join(",")+")) AND type IN ('similar','evolve','conflict')").all(...ids,...ids);
for(const e of edges) console.log("EDGE",JSON.stringify(e));
