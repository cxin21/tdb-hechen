
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require=createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec=require("sqlite-vec");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true,allowExtension:true});
sqliteVec.load(db);
const ids=["m_1794284660134_58cc914d","m_1794199399896_f39839c8","m_1794270526207_f3b26ae7","m_1794271634617_29f21ac1","m_1794279683980_33d5cc4a","m_1794280712898_3b5355dd","m_1793783750552_68b4089e","m_1794257336173_02d744fe","m_1792039140757_13796d04"];
const cos=(x,y)=>{const A=Float32Array.from(x),B=Float32Array.from(y);let d=0,a=0,b=0;for(let i=0;i<A.length;i++){d+=A[i]*B[i];a+=A[i]*A[i];b+=B[i]*B[i];}return d/Math.sqrt(a*b);};
for(const id of ids){ const r=db.prepare("SELECT record_id,valid_end,valid_start,session_id,created_time,substr(content,1,50) c FROM l1_records WHERE record_id=?").get(id);
  console.log("REC",id, r?JSON.stringify({ve:r.valid_end,vs:r.valid_start,sess:String(r.session_id).slice(0,14),ct:r.created_time,c:String(r.c).replace(/\s+/g," ")}):"MISSING"); }
const pairs=[["m_1794284660134_58cc914d","m_1794199399896_f39839c8"],["m_1794270526207_f3b26ae7","m_1794271634617_29f21ac1"],["m_1794279683980_33d5cc4a","m_1794280712898_3b5355dd"]];
for(const [a,b] of pairs){ const va=db.prepare("SELECT embedding FROM l1_vec WHERE record_id=?").get(a), vb=db.prepare("SELECT embedding FROM l1_vec WHERE record_id=?").get(b);
  console.log("PAIR",a,b,"cos",va&&vb?cos(va.embedding,vb.embedding).toFixed(4):"NO_VEC"); }
db.close();
