
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const req = createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec = req("sqlite-vec");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true, allowExtension: true });
sqliteVec.load(db);
const { classifyContentCardinality } = await import("file:///D:/TDB/td-agemem/MemoryCore/src/core/record/cardinality.ts");
const toVec=(v)=>{const b=Buffer.from(v.buffer??v, v.byteOffset??0, v.byteLength??v.length); return new Float32Array(b.buffer, b.byteOffset, Math.floor(b.byteLength/4));};
const cos=(a,b)=>{let s=0,na=0,nb=0;for(let i=0;i<a.length;i++){s+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];}return s/(Math.sqrt(na)*Math.sqrt(nb));};
const rows = db.prepare("SELECT r.record_id,r.content,r.type,r.session_id,r.created_time,r.valid_end,r.valid_start,r.source_message_ids,v.embedding FROM l1_records r JOIN l1_vec v ON v.record_id=r.record_id").all();
const bySess=new Map();
for(const r of rows){const k=r.session_id||""; if(!bySess.has(k))bySess.set(k,[]); bySess.get(k).push(r);}
const edgeQ=db.prepare("SELECT type,strength,created_at FROM l1_links WHERE (source_id=? AND target_id=?) OR (source_id=? AND target_id=?)");
let out=[];
for(const arr of bySess.values()){for(let i=0;i<arr.length;i++)for(let j=i+1;j<arr.length;j++){
  const A=arr[i],B=arr[j]; if(A.valid_end||B.valid_end) continue;
  const c=cos(toVec(A.embedding),toVec(B.embedding)); if(c<0.95) continue;
  const clA=classifyContentCardinality(A.content), clB=classifyContentCardinality(B.content);
  if(clA.cardinality==="multi"||clB.cardinality==="multi") continue;
  const e=edgeQ.all(A.record_id,B.record_id,B.record_id,A.record_id);
  out.push({c:+c.toFixed(4),A:A.record_id,B:B.record_id,typeA:A.type,typeB:B.type,
    msgEq:A.source_message_ids===B.source_message_ids,
    atA:A.created_time, atB:B.created_time,
    cuA:clA.reason, cuB:clB.reason,
    edges:e.map(x=>x.type+":"+x.strength+":"+(x.created_at||"")).join("|"),
    a:A.content.slice(0,60), b:B.content.slice(0,60)});
}}
console.log("SINGLE_BOTH_ALIVE",out.length);
for(const o of out) console.log(JSON.stringify(o));
