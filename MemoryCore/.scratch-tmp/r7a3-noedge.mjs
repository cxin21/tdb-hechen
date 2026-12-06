
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const req = createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec = req("sqlite-vec");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true, allowExtension: true });
sqliteVec.load(db);
const toVec=(v)=>{const b=Buffer.from(v.buffer??v, v.byteOffset??0, v.byteLength??v.length); return new Float32Array(b.buffer, b.byteOffset, Math.floor(b.byteLength/4));};
const cos=(a,b)=>{let s=0,na=0,nb=0;for(let i=0;i<a.length;i++){s+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];}return s/(Math.sqrt(na)*Math.sqrt(nb));};
const rows = db.prepare("SELECT r.record_id,r.content,r.session_id,r.created_time,r.source_message_ids,v.embedding FROM l1_records r JOIN l1_vec v ON v.record_id=r.record_id WHERE r.valid_end IS NULL OR r.valid_end=''").all();
const bySess=new Map();
for(const r of rows){ const k=r.session_id||""; if(!bySess.has(k))bySess.set(k,[]); bySess.get(k).push(r); }
const pairs=[];
for(const [sess,arr] of bySess){ for(let i=0;i<arr.length;i++) for(let j=i+1;j<arr.length;j++){ const c=cos(toVec(arr[i].embedding),toVec(arr[j].embedding)); if(c>=0.95) pairs.push({a:arr[i],b:arr[j],c,sess}); } }
const edgeStmt=db.prepare("SELECT type,strength,created_at,source_id,target_id FROM l1_links WHERE (source_id=? AND target_id=?) OR (source_id=? AND target_id=?)");
const noedge=[];
for(const p of pairs){ const es=edgeStmt.all(p.a.record_id,p.b.record_id,p.b.record_id,p.a.record_id); if(es.length===0) noedge.push({...p,es}); }
console.log("GE95",pairs.length,"NOEDGE",noedge.length);
noedge.sort((x,y)=>y.c-x.c);
for(const p of noedge){
  const ba=String(p.a.record_id).split("_")[1], bb=String(p.b.record_id).split("_")[1];
  console.log("PAIR",p.c.toFixed(4),"sameBatch="+(ba===bb),"a="+p.a.record_id,"@"+p.a.created_time,"b="+p.b.record_id,"@"+p.b.created_time,"sameTxt="+(p.a.content===p.b.content));
}
