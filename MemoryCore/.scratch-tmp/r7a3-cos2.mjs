
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require = createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec = require("sqlite-vec");
const { classifyContentCardinality } = await import("file:///D:/TDB/td-agemem/MemoryCore/src/core/record/cardinality.ts");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true,allowExtension:true});
sqliteVec.load(db);
const pairs=db.prepare(`SELECT l.source_id,l.target_id,s.content sc,s.source_message_ids sid,t.source_message_ids tid FROM l1_links l JOIN l1_records s ON s.record_id=l.source_id JOIN l1_records t ON t.record_id=l.target_id WHERE l.type='similar' AND l.strength=1 AND (s.valid_end IS NULL OR s.valid_end='') AND (t.valid_end IS NULL OR t.valid_end='')`).all();
let ge95=0,ge90=0,errs=0,multiVeto95=0; const ex=[];
for(const p of pairs){
  try{
    const a=db.prepare("SELECT embedding FROM l1_vec WHERE record_id=?").get(p.source_id);
    const b=db.prepare("SELECT embedding FROM l1_vec WHERE record_id=?").get(p.target_id);
    if(!a||!b){errs++;continue;}
    const va=JSON.parse(JSON.stringify(a.embedding)); // may be Uint8Array
    const A=Float32Array.from(a.embedding), B=Float32Array.from(b.embedding);
    let dot=0,na=0,nb=0;
    for(let i=0;i<A.length;i++){dot+=A[i]*B[i];na+=A[i]*A[i];nb+=B[i]*B[i];}
    const cos=dot/Math.sqrt(na*nb);
    if(cos>=0.90) ge90++;
    if(cos>=0.95){ ge95++; const v=classifyContentCardinality(String(p.sc||"")); if(!v.cardinality.includes("single")) multiVeto95++; if(ex.length<3) ex.push({cos:+cos.toFixed(4),cue:v.reason,sameMsg:p.sid===p.tid,s:String(p.sc).slice(0,90).replace(/\s+/g," ")}); }
  }catch(e){errs++;}
}
console.log("LIVEMERGE",pairs.length,"GE90",ge90,"GE95",ge95,"GE95_gateVETO",multiVeto95,"ERR",errs);
for(const e of ex) console.log("EX",JSON.stringify(e));
db.close();
