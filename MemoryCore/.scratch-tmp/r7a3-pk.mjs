
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const all=(s,...p)=>db.prepare(s).all(...p);
console.log("TABLES",JSON.stringify(all("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%person%'").map(r=>r.name)));
for(const k of ["p_name_7bf1a845fb95","p_name_25fd68dbb117","p_b38a137ab63b","p_9014f2235ec1"]){
  const l1=all("SELECT record_id,substr(content,1,90) c FROM l1_records WHERE content LIKE ? LIMIT 2", "%"+k+"%");
  console.log(k, "l1hits", l1.length, JSON.stringify(l1).slice(0,300));
}
// any persona rows referencing rel ids or person keys?
console.log("PERSONA_KEYS",JSON.stringify(all("SELECT key, count(*) c FROM soul_persona GROUP BY key ORDER BY c DESC LIMIT 12")));
db.close();
