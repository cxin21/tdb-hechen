
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require=createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true,allowExtension:true});
require("sqlite-vec").load(db);
const all=(s,...p)=>db.prepare(s).all(...p);
console.log("EP_SCHEMA",JSON.stringify(all("SELECT sql FROM sqlite_master WHERE name='soul_episodes'")[0]).slice(0,600));
console.log("EP_COUNT",JSON.stringify(all("SELECT count(*) c FROM soul_episodes")));
console.log("PERSONA_STATE",JSON.stringify(all("SELECT state, count(*) c, sum(CASE WHEN valid_to IS NOT NULL AND valid_to!='' THEN 1 ELSE 0 END) ended FROM soul_persona GROUP BY state")));
console.log("TRAIT",JSON.stringify(all("SELECT count(*) c FROM soul_trait_state")));
db.close();
