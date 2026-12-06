
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require=createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec=require("sqlite-vec");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true,allowExtension:true});
sqliteVec.load(db);
const all=(s,...p)=>db.prepare(s).all(...p);
console.log("CONTENTS");
for(const id of ["m_1794284660134_58cc914d","m_1794199399896_f39839c8"]){
  const r=all("SELECT record_id,content FROM l1_records WHERE record_id=?",id)[0];
  console.log(JSON.stringify(r).slice(0,900));
}
db.close();
