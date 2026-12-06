
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const req = createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec = req("sqlite-vec");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true, allowExtension: true });
sqliteVec.load(db);
const toVec=(v)=>{const b=Buffer.from(v.buffer??v, v.byteOffset??0, v.byteLength??v.length); return new Float32Array(b.buffer, b.byteOffset, Math.floor(b.byteLength/4));};
const cos=(a,b)=>{let s=0,na=0,nb=0;for(let i=0;i<a.length;i++){s+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];}return s/(Math.sqrt(na)*Math.sqrt(nb));};
const rows = db.prepare("SELECT r.record_id,r.content,r.type,r.session_id,v.embedding FROM l1_records r JOIN l1_vec v ON v.record_id=r.record_id WHERE r.valid_end IS NULL OR r.valid_end=''").all();
const bySess=new Map();
for(const r of rows){ const k=r.session_id||""; if(!bySess.has(k))bySess.set(k,[]); bySess.get(k).push(r); }
const pairs=[];
for(const [sess,arr] of bySess){ for(let i=0;i<arr.length;i++) for(let j=i+1;j<arr.length;j++){ const c=cos(toVec(arr[i].embedding),toVec(arr[j].embedding)); if(c>=0.95) pairs.push({a:arr[i],b:arr[j],c}); } }
pairs.sort((x,y)=>y.c-x.c);
const show=(p,tag)=>{
  console.log("=== "+tag+" c="+p.c.toFixed(4)+" sess="+String(p.a.session_id).slice(0,20)+" type="+p.a.type+"/"+p.b.type);
  console.log(" A["+p.a.record_id+"]: "+String(p.a.content).replace(/\s+/g," ").slice(0,320));
  console.log(" B["+p.b.record_id+"]: "+String(p.b.content).replace(/\s+/g," ").slice(0,320));
};
for(const p of pairs.slice(0,6)) show(p,"TOP");
const mid=pairs.slice(40,44); for(const p of mid) show(p,"MID");
const tail=pairs.slice(80); for(const p of tail) show(p,"TAIL");
