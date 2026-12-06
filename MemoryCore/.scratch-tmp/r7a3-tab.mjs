
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const req = createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec = req("sqlite-vec");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true, allowExtension: true });
sqliteVec.load(db);
const { classifyContentCardinality } = await import("file:///D:/TDB/td-agemem/MemoryCore/src/core/record/cardinality.ts");
const toVec=(v)=>{const b=Buffer.from(v.buffer??v, v.byteOffset??0, v.byteLength??v.length); return new Float32Array(b.buffer, b.byteOffset, Math.floor(b.byteLength/4));};
const cos=(a,b)=>{let s=0,na=0,nb=0;for(let i=0;i<a.length;i++){s+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];}return s/(Math.sqrt(na)*Math.sqrt(nb));};
const rows = db.prepare("SELECT r.record_id,r.content,r.created_time,r.session_id,r.source_message_ids,v.embedding FROM l1_records r JOIN l1_vec v ON v.record_id=r.record_id WHERE r.valid_end IS NULL OR r.valid_end=''").all();
const bySess=new Map();
for(const r of rows){const k=r.session_id||""; if(!bySess.has(k))bySess.set(k,[]); bySess.get(k).push(r);}
const edgeQ=db.prepare("SELECT type,strength FROM l1_links WHERE (source_id=? AND target_id=?) OR (source_id=? AND target_id=?)");
const tab={};
const noEdgeSingle=[];
for(const arr of bySess.values()){for(let i=0;i<arr.length;i++)for(let j=i+1;j<arr.length;j++){
  const A=arr[i],B=arr[j];
  const c=cos(toVec(A.embedding),toVec(B.embedding)); if(c<0.95) continue;
  const e=edgeQ.all(A.record_id,B.record_id,B.record_id,A.record_id);
  const hasMerge=e.some(x=>x.type==="similar"&&x.strength===1);
  const hasWeak=e.some(x=>x.type==="similar"&&x.strength!==1);
  const hasOther=e.some(x=>x.type!=="similar");
  const cA=classifyContentCardinality(A.content), cB=classifyContentCardinality(B.content);
  const multi=(cA.cardinality==="multi"||cB.cardinality==="multi");
  const key=(hasMerge?"merge":hasWeak?"weakSim":hasOther?"otherEdge":"none")+"|"+(multi?"multi":"bothSingle");
  tab[key]=(tab[key]||0)+1;
  if(!hasMerge&&!hasWeak&&!hasOther&&!multi) noEdgeSingle.push({c:+c.toFixed(4),A:A.record_id,B:B.record_id,msgEq:A.source_message_ids===B.source_message_ids,atA:A.created_time,atB:B.created_time});
}}
console.log("CROSSTAB",JSON.stringify(tab));
console.log("NOEDGE_SINGLE",noEdgeSingle.length);
for(const x of noEdgeSingle) console.log("  ",JSON.stringify(x));
