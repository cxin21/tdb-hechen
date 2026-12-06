
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const self = db.prepare("SELECT source_id,target_id,type,strength,created_at FROM l1_links WHERE source_id=target_id").all();
console.log("SELF_LOOPS",self.length,JSON.stringify(self.slice(0,6)));
const byType = db.prepare("SELECT type,COUNT(*) c FROM l1_links GROUP BY type ORDER BY c DESC").all();
console.log("LINK_TYPES",JSON.stringify(byType));
const str = db.prepare("SELECT strength,COUNT(*) c FROM l1_links WHERE type='similar' GROUP BY strength ORDER BY c DESC LIMIT 5").all();
console.log("SIM_STRENGTH",JSON.stringify(str));
