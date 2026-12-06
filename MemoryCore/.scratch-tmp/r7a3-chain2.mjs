
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const req = createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec = req("sqlite-vec");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true, allowExtension: true });
sqliteVec.load(db);
const { classifyContentCardinality } = await import("file:///D:/TDB/td-agemem/MemoryCore/src/core/record/cardinality.ts");
const toVec=(v)=>{const b=Buffer.from(v.buffer??v, v.byteOffset??0, v.byteLength??v.length); return new Float32Array(b.buffer, b.byteOffset, Math.floor(b.byteLength/4));};
const cos=(a,b)=>{let s=0,na=0,nb=0;for(let i=0;i<a.length;i++){s+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];}return s/(Math.sqrt(na)*Math.sqrt(nb));};
const ids=["m_1792798268471_24cffe8a","m_1793589306763_0c152589","m_1794275324674_328372bf","m_1794283759058_7dc0ca9f","m_1794284521273_fc72e23a"];
const q=db.prepare("SELECT r.record_id,r.type,r.created_time,r.valid_end,r.content,v.embedding FROM l1_records r JOIN l1_vec v ON v.record_id=r.record_id WHERE r.record_id=?");
const rows=ids.map(i=>q.get(i));
for(const r of rows){ const cl=classifyContentCardinality(r.content); console.log(r.record_id, r.type, r.created_time, "ve="+JSON.stringify(r.valid_end), close=cl.cardinality+"/"+cl.reason, "len="+r.content.length); }
for(let i=0;i<rows.length;i++)for(let j=i+1;j<rows.length;j++) console.log("COS",rows[i].record_id,rows[j].record_id,cos(toVec(rows[i].embedding),toVec(rows[j].embedding)).toFixed(4));
// how many "shared target chains" have >=3 live sources
const edges=db.prepare("SELECT source_id,target_id FROM l1_links WHERE type='similar' AND strength=1").all();
const liveIds=new Set(db.prepare("SELECT record_id FROM l1_records WHERE valid_end IS NULL OR valid_end=''").all().map(r=>r.record_id));
const byT=new Map();
for(const e of edges){ if(!liveIds.has(e.source_id)) continue; if(!byT.has(e.target_id))byT.set(e.target_id,new Set()); byT.get(e.target_id).add(e.source_id); }
const dist={}; let ge3=0;
for(const [,s] of byT){ if(s.size>=2){ dist[s.size]=(dist[s.size]||0)+1; if(s.size>=3) ge3++; } }
console.log("CHAIN_SIZE_DIST",JSON.stringify(dist),"CHAINS_GE3",ge3);
