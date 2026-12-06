
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const req = createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec = req("sqlite-vec");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true, allowExtension: true });
sqliteVec.load(db);
const st=db.prepare("SELECT record_id, updated_time FROM l1_vec WHERE record_id=?");
const cst=db.prepare("SELECT record_id, created_time FROM l1_records WHERE record_id=?");
const ids=["m_1794286414163_261c59b4","m_1794286430331_f3ad3e59","m_1794285218913_fa439b42","m_1794286360129_24881c14","m_1794286400325_1d2dfbe3","m_1794287257062_deeee5ff","m_1794276737939_23e23a71","m_1794287304804_f9821da2","m_1794283765639_8d286119","m_1794281541333_1c55b086","m_1794281541333_4042e9b7","m_1794284660134_58cc914d"];
for(const i of ids){ const v=st.get(i), c=cst.get(i); console.log([i,"created="+(c?c.created_time:"?"),"vec_updated="+(v?v.updated_time:"NO_VEC")].join(" | ")); }
const n=db.prepare("SELECT COUNT(*) c, SUM(CASE WHEN updated_time='' OR updated_time IS NULL THEN 1 ELSE 0 END) e FROM l1_vec").get();
const rec=db.prepare("SELECT COUNT(*) c FROM l1_records").get();
const live=db.prepare("SELECT COUNT(*) c FROM l1_records WHERE valid_end IS NULL OR valid_end=''").get();
console.log("VEC_ROWS",n.c,"EMPTY_UPDATED_TIME",n.e,"L1_ALL",rec.c,"L1_LIVE",live.c);
