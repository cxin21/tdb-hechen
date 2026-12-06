
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const req = createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec = req("sqlite-vec");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true, allowExtension: true });
sqliteVec.load(db);
const { classifyContentCardinality } = await import("file:///D:/TDB/td-agemem/MemoryCore/src/core/record/cardinality.ts");
const toVec=(v)=>{const b=Buffer.from(v.buffer??v, v.byteOffset??0, v.byteLength??v.length); return new Float32Array(b.buffer, b.byteOffset, Math.floor(b.byteLength/4));};
const cos=(a,b)=>{let s=0,na=0,nb=0;for(let i=0;i<a.length;i++){s+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];}return s/(Math.sqrt(na)*Math.sqrt(nb));};
const rows = db.prepare("SELECT r.record_id,r.content,r.session_id,r.valid_end,v.embedding FROM l1_records r JOIN l1_vec v ON v.record_id=r.record_id WHERE r.valid_end IS NULL OR r.valid_end=''").all();
const bySess=new Map();
for(const r of rows){ const k=r.session_id||""; if(!bySess.has(k))bySess.set(k,[]); bySess.get(k).push(r); }
const pairs=[];
for(const [s,arr] of bySess){ for(let i=0;i<arr.length;i++) for(let j=i+1;j<arr.length;j++){ const c=cos(toVec(arr[i].embedding),toVec(arr[j].embedding)); if(c>=0.95) pairs.push({a:arr[i],b:arr[j],c}); } }
const edge=db.prepare("SELECT type,strength FROM l1_links WHERE ((source_id=? AND target_id=?) OR (source_id=? AND target_id=?)) AND type='similar' AND strength=1");
let merge=0, srcMulti=0, bothAlive=0, ex=[];
for(const p of pairs){
  const e=edge.all(p.a.record_id,p.b.record_id,p.b.record_id,p.a.record_id);
  if(e.length>0){ merge++;
    const cl=classifyContentCardinality(p.a.content);
    if(cl.cardinality==="multi") srcMulti++;
    const aAlive=!p.a.valid_end, bAlive=!p.b.valid_end;
    if(aAlive&&bAlive) bothAlive++;
    if(ex.length<3) ex.push({c:+p.c.toFixed(4),a:p.a.record_id,b:p.b.record_id,cl:cl.cardinality,cue:cl.reason});
  }
}
console.log(JSON.stringify({GE95:pairs.length,WITH_MERGE_EDGE:merge,SRC_MULTI:srcMulti,BOTH_ALIVE:bothAlive,EX:ex},null,0));
