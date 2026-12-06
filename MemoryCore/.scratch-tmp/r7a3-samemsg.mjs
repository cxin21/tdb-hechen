
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require=createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec=require("sqlite-vec");
const { classifyContentCardinality } = await import("file:///D:/TDB/td-agemem/MemoryCore/src/core/record/cardinality.ts");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true,allowExtension:true});
sqliteVec.load(db);
const pairs=db.prepare(`SELECT s.record_id sid,s.content sc,s.source_message_ids sm,t.record_id tid,t.content tc,t.source_message_ids tm FROM l1_links l JOIN l1_records s ON s.record_id=l.source_id JOIN l1_records t ON t.record_id=l.target_id WHERE l.type='similar' AND l.strength=1 AND (s.valid_end IS NULL OR s.valid_end='') AND (t.valid_end IS NULL OR t.valid_end='') AND COALESCE(s.source_message_ids,'')!='' AND s.source_message_ids=t.source_message_ids`).all();
const cos=(x,y)=>{const A=Float32Array.from(x),B=Float32Array.from(y);let d=0,a=0,b=0;for(let i=0;i<A.length;i++){d+=A[i]*B[i];a+=A[i]*A[i];b+=B[i]*B[i];}return d/Math.sqrt(a*b);};
let ge95=0,ge90=0,identical=0; const ex=[];
for(const p of pairs){ const a=db.prepare("SELECT embedding FROM l1_vec WHERE record_id=?").get(p.sid), b=db.prepare("SELECT embedding FROM l1_vec WHERE record_id=?").get(p.tid);
  if(!a||!b) continue; const c=cos(a.embedding,b.embedding);
  if(c>=0.95) ge95++; else if(c>=0.90) ge90++;
  const same=String(p.sc).replace(/\s+/g,"")===String(p.tc).replace(/\s+/g,"");
  if(same) identical++;
  if(c>=0.90 && ex.length<3) ex.push({cos:+c.toFixed(4),identical:same,cue:classifyContentCardinality(String(p.sc)).reason,s:String(p.sc).slice(0,110).replace(/\s+/g," ")});
}
console.log("SAME_MSG_LIVE_PAIRS",pairs.length,"GE95",ge95,"GE90_94",ge90,"IDENTICAL_TEXT",identical);
for(const e of ex) console.log("EX",JSON.stringify(e));
db.close();
