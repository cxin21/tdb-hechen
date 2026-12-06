
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require=createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
require("sqlite-vec").load(null);
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true,allowExtension:true});
require("sqlite-vec").load(db);
const all=(s,...p)=>db.prepare(s).all(...p);
console.log("VALID_END",JSON.stringify(all("SELECT count(*) c FROM l1_records WHERE valid_end IS NOT NULL AND valid_end!=''")));
console.log("SAMPLE_VE",JSON.stringify(all("SELECT record_id,valid_start,valid_end,created_time FROM l1_records WHERE valid_end IS NOT NULL AND valid_end!='' LIMIT 3")));
console.log("EPISODES",JSON.stringify(all("SELECT count(*) c, min(created_at) mn, max(created_at) mx FROM soul_episodes")));
console.log("PERSONA_STATE",JSON.stringify(all("SELECT state, count(*) c, sum(CASE WHEN valid_to IS NOT NULL AND valid_to!='' THEN 1 ELSE 0 END) ended FROM soul_persona GROUP BY state")));
db.close();
