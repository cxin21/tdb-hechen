
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require=createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec=require("sqlite-vec");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true,allowExtension:true});
sqliteVec.load(db);
const all=(s,...p)=>db.prepare(s).all(...p);
const rows=all("SELECT record_id,source_message_ids,created_time,content,type,valid_end,session_id FROM l1_records WHERE record_id LIKE 'm_%'");
const parse=(b)=>new Float32Array(b.buffer? b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength): b);
const vmap=new Map(); for(const r of all("SELECT record_id,embedding FROM l1_vec")) vmap.set(r.record_id,parse(r.embedding));
const cos=(a,b)=>{let d=0,na=0,nb=0;for(let i=0;i<a.length;i++){d+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];}return d/Math.sqrt(na*nb);};
const g=new Map();
for(const r of rows){ if(!r.source_message_ids) continue; if(!g.has(r.source_message_ids))g.set(r.source_message_ids,[]); g.get(r.source_message_ids).push(r); }
const hits=[];
for(const v of g.values()){
  if(v.length<2||v.length>12) continue;
  for(let i=0;i<v.length;i++)for(let j=i+1;j<v.length;j++){
    if(v[i].type!==v[j].type) continue;
    const a=vmap.get(v[i].record_id),b=vmap.get(v[j].record_id); if(!a||!b)continue;
    const c=cos(a,b); if(c<0.95) continue;
    const da=!!(v[i].valid_end&&String(v[i].valid_end)), db2=!!(v[j].valid_end&&String(v[j].valid_end));
    if(da||db2) continue;
    hits.push({c:+c.toFixed(4),type:v[i].type,a:v[i].record_id,b:v[j].record_id,ta:String(v[i].content).slice(0,70),tb:String(v[j].content).slice(0,70),at:v[i].created_time,bt:v[j].created_time});
  }
}
console.log("LIVE_SAME_TYPE_DUP_PAIRS",hits.length);
console.log(JSON.stringify(hits.slice(0,10),null,0));
// edges among these
for(const h of hits.slice(0,6)){
  const e=all("SELECT type,strength,source_id,target_id FROM l1_links WHERE (source_id=? AND target_id=?) OR (source_id=? AND target_id=?)",h.a,h.b,h.b,h.a);
  console.log("EDGE",h.a.slice(0,24),h.b.slice(0,24),JSON.stringify(e));
}
db.close();
