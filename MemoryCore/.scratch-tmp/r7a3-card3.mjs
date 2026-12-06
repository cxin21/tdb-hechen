
import { DatabaseSync } from "node:sqlite";
const { classifyContentCardinality } = await import("file:///D:/TDB/td-agemem/MemoryCore/src/core/record/cardinality.ts");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const ids=["m_1794270526207_f3b26ae7","m_1794271634617_29f21ac1","m_1794279683980_33d5cc4a","m_1794280712898_3b5355dd","m_1794270526079_e51d6f73","m_1794273636487_6353ca6b"];
for(const id of ids){ const r=db.prepare("SELECT content FROM l1_records WHERE record_id=?").get(id); if(!r){console.log(id,"MISSING");continue;} const v=classifyContentCardinality(String(r.content)); console.log(id,"=>",v.cardinality,v.reason,"|",String(r.content).slice(0,70).replace(/\s+/g," ")); }
db.close();
