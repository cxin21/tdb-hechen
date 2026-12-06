
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const req = createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec = req("sqlite-vec");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true, allowExtension: true });
sqliteVec.load(db);
const toVec=(v)=>{const b=Buffer.from(v.buffer??v, v.byteOffset??0, v.byteLength??v.length); return new Float32Array(b.buffer, b.byteOffset, Math.floor(b.byteLength/4));};
const cos=(a,b)=>{let s=0,na=0,nb=0;for(let i=0;i<a.length;i++){s+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];}return s/(Math.sqrt(na)*Math.sqrt(nb));};
const rows = db.prepare("SELECT r.record_id,r.content,r.session_id,r.created_time,v.embedding FROM l1_records r JOIN l1_vec v ON v.record_id=r.record_id WHERE r.valid_end IS NULL OR r.valid_end=''").all();
const byBatch=new Map();
for(const r of rows){ const k=String(r.record_id).split("_")[1]; if(!byBatch.has(k))byBatch.set(k,[]); byBatch.get(k).push(r); }
console.log("BATCHES",byBatch.size,"ROWS",rows.length);
const cnt={g82:0,g90:0,g95:0};
for(const [k,arr] of byBatch){ for(let i=0;i<arr.length;i++) for(let j=i+1;j<arr.length;j++){ const c=cos(toVec(arr[i].embedding),toVec(arr[j].embedding)); if(c>=0.82)cnt.g82++; if(c>=0.90)cnt.g90++; if(c>=0.95)cnt.g95++; } }
console.log("SAMEBATCH_PAIRS",JSON.stringify(cnt));
