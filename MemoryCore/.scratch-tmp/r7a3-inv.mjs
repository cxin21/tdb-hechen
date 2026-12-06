
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const all=(s,...p)=>db.prepare(s).all(...p);
console.log("EDGE_TYPES",JSON.stringify(all("SELECT type,count(*) c,sum(CASE WHEN strength=1 THEN 1 ELSE 0 END) s1 FROM l1_links GROUP BY type")));
console.log("SIM_S1_TARGETS_ALIVE",JSON.stringify(all(`SELECT count(*) c FROM l1_links l JOIN l1_records r ON r.record_id=l.target_id WHERE l.type='similar' AND l.strength=1 AND (r.valid_end IS NULL OR r.valid_end='')`)));
console.log("SIM_S1_TOTAL",JSON.stringify(all("SELECT count(*) c FROM l1_links WHERE type='similar' AND strength=1")));
console.log("EVOLVE_TARGETS_ALIVE",JSON.stringify(all(`SELECT count(*) c FROM l1_links l JOIN l1_records r ON r.record_id=l.target_id WHERE l.type='evolve' AND (r.valid_end IS NULL OR r.valid_end='')`)));
console.log("ARCH_BY_TYPE",JSON.stringify(all("SELECT count(*) c FROM l1_archive")));
// for pair 2 detail
console.log("LINKS_PAIR2",JSON.stringify(all("SELECT source_id,target_id,type,strength,created_at FROM l1_links WHERE source_id IN ('m_1794270526207_f3b26ae7','m_1794271634617_29f21ac1') OR target_id IN ('m_1794270526207_f3b26ae7','m_1794271634617_29f21ac1')")));
db.close();
