
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require=createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec=require("sqlite-vec");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true,allowExtension:true});
sqliteVec.load(db);
const all=(s,...p)=>db.prepare(s).all(...p);
const rows=all("SELECT record_id,source_message_ids,created_time,content,type FROM l1_records WHERE record_id LIKE 'm_%'");
const parse=(b)=>new Float32Array(b.buffer? b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength): b);
const vmap=new Map(); for(const r of all("SELECT record_id,embedding FROM l1_vec")) vmap.set(r.record_id,parse(r.embedding));
const cos=(a,b)=>{let d=0,na=0,nb=0;for(let i=0;i<a.length;i++){d+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];}return d/Math.sqrt(na*nb);};
// group by source_message_ids among m_ rows
const g=new Map();
for(const r of rows){ if(!r.source_message_ids) continue; if(!g.has(r.source_message_ids))g.set(r.source_message_ids,[]); g.get(r.source_message_ids).push(r); }
let pairs=0, ge095=0, ge082=0; const ex=[];
for(const v of g.values()){
  if(v.length<2||v.length>12) continue;
  for(let i=0;i<v.length;i++)for(let j=i+1;j<v.length;j++){
    const a=vmap.get(v[i].record_id),b=vmap.get(v[j].record_id); if(!a||!b)continue;
    const c=cos(a,b); pairs++;
    if(c>=0.82)ge082++;
    if(c>=0.95){ ge095++; if(ex.length<12) ex.push({c:+c.toFixed(4),a:v[i].record_id,at:v[i].created_time,b:v[j].record_id,bt:v[j].created_time,ta:String(v[i].content).slice(0,60),tb:String(v[j].content).slice(0,60)}); }
  }
}
console.log("M_ROWS",rows.length,"PAIRS",pairs,"ge082",ge082,"ge095",ge095);
console.log("EX",JSON.stringify(ex,null,0));
db.close();
