
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require=createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec=require("sqlite-vec");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true,allowExtension:true});
sqliteVec.load(db);
const all=(s,...p)=>db.prepare(s).all(...p);
const rows=all("SELECT record_id,source_message_ids,created_time,session_id,content,type FROM l1_records WHERE source_message_ids IS NOT NULL AND source_message_ids<>''");
const groups=new Map();
for(const r of rows){ const k=r.source_message_ids; if(!groups.has(k))groups.set(k,[]); groups.get(k).push(r); }
const multi=[...groups.values()].filter(v=>v.length>1);
console.log("ROWS_WITH_SRC",rows.length,"DISTINCT_SRC",groups.size,"MULTI_GROUPS",multi.length,"MULTI_ROWS",multi.reduce((a,v)=>a+v.length,0));
const parse=(b)=>new Float32Array(b.buffer? b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength): b);
const vmap=new Map();
for(const r of all("SELECT record_id,embedding FROM l1_vec")) vmap.set(r.record_id,parse(r.embedding));
const cos=(a,b)=>{let d=0,na=0,nb=0;for(let i=0;i<a.length;i++){d+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];}return d/Math.sqrt(na*nb);};
let pairs=0,hi=0,mid=0; const ex=[];
for(const v of multi){
  for(let i=0;i<v.length;i++)for(let j=i+1;j<v.length;j++){
    const a=vmap.get(v[i].record_id), b=vmap.get(v[j].record_id); if(!a||!b) continue;
    const c=cos(a,b); pairs++;
    if(c>=0.82){ mid++; if(ex.length<10) ex.push({c:+c.toFixed(4),a:v[i].record_id,at:v[i].created_time,ta:String(v[i].content).slice(0,28),b:v[j].record_id,bt:v[j].created_time,tb:String(v[j].content).slice(0,28)}); }
    if(c>=0.95) hi++;
  }
}
console.log("GROUPS",multi.length,"PAIRS",pairs,"ge082",mid,"ge095",hi);
console.log("EX",JSON.stringify(ex,null,0));
// also: cross-row duplicate content length distribution
db.close();
