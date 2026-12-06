
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const all=(s,...p)=>db.prepare(s).all(...p);
console.log("SP_SCHEMA",JSON.stringify(all("SELECT sql FROM sqlite_master WHERE name='soul_person'")[0]).slice(0,700));
const cols=all("PRAGMA table_info(soul_person)").map(r=>r.name);
console.log("SP_COLS",JSON.stringify(cols));
console.log("SP_COUNT",JSON.stringify(all("SELECT count(*) c FROM soul_person")));
console.log("SP_SAMPLE",JSON.stringify(all("SELECT * FROM soul_person LIMIT 3")).slice(0,1200));
db.close();
