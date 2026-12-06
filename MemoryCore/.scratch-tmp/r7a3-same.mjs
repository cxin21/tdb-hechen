
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require=createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec=require("sqlite-vec");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true,allowExtension:true});
sqliteVec.load(db);
const all=(s,...p)=>db.prepare(s).all(...p);
// group by identical source_message_ids, only groups of 2..8 for tractability
const rows=all("SELECT record_id,source_message_ids,created_time,session_id,content FROM l1_records WHERE source_message_ids IS NOT NULL AND source_message_ids<>''");
const groups=new Map();
for(const r of rows){ const k=r.source_message_ids; if(!groups.has(k))groups.set(k,[]); }
console.log("ROWS_WITH_SRC",rows.length,"DISTINCT_SRC",groups.size);
const multi=[...groups.entries()].filter(([k,v])=>v.length>1);
console.log("SRC_WITH_MULTI_ROWS",multi.length, "TOTAL_MULTI_ROWS", multi.reduce((a,[,v])=>a+v.length,0));
const parse=(b)=>new Float32Array(b.buffer? b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength): b);
const vecOf=(id)=>{const r=db.prepare("SELECT embedding FROM l1_vec WHERE record_id=?").get(id); return r?parse(r.embedding):null;};
const cos=(a,b)=>{let d=0,na=0,nb=0;for(let i=0;i<a.length;i++){d+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];}return d/Math.sqrt(na*nb);};
let pairs=0, hi=0, mid=0; const ex=[];
for(const [k,v] of multi.slice(0,120)){ // bounded
  for(let i=0;i<v.length;i++)for(let j=i+1;j<v.length;j++){
    const a=vecOf(v[i].record_id), b=vecOf(v[j].record_id); if(!a||!b) continue;
    const c=cos(a,b); pairs++;
    if(c>=0.82){ mid++; if(ex.length<10) ex.push({c:+c.toFixed(4), a:v[i].record_id, at:v[i].created_time, b:v[j].record_id, bt:v[j].created_time, ta:String(v[i].content).slice(0,30), tb:String(v[j].content).slice(0,30)}); }
    if(c>=0.95) hi++;
  }
}
console.log("SAMPLED_SRC_GROUPS",Math.min(120,multi.length),"PAIRS",pairs,"ge082",mid,"ge095",hi);
console.log("EX",JSON.stringify(ex,null,0));
db.close();
