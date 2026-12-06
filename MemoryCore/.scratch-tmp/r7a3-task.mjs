
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const ids=["m_1794281541333_1c55b086","m_1794281541333_4042e9b7","m_1794286414163_261c59b4","m_1794286430331_f3ad3e59","m_1794285218913_fa439b42","m_1794286360129_24881c14","m_1794276737939_23e23a71","m_1794287304804_f9821da2","m_1794287688232_11223ded","m_1794287910087_a2b82d0d","m_1794268856617_9149d27f","m_1794268856617_4aa4bdea"];
const st=db.prepare("SELECT record_id,session_id,task_id,session_key,created_time FROM l1_records WHERE record_id=?");
for(const i of ids){ const r=st.get(i); console.log(r?[i,String(r.session_id).slice(0,18),"task="+String(r.task_id),"skey="+String(r.session_key).slice(0,24),r.created_time].join(" | "):i+" MISSING"); }
