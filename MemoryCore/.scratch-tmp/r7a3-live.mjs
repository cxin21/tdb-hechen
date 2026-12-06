
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require=createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec=require("sqlite-vec");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true,allowExtension:true});
sqliteVec.load(db);
const all=(s,...p)=>db.prepare(s).all(...p);
const rows=all("SELECT record_id,source_message_ids,created_time,content,valid_end FROM l1_records WHERE record_id LIKE 'm_%'");
const parse=(b)=>new Float32Array(b.buffer? b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength): b);
const vmap=new Map(); for(const r of all("SELECT record_id,embedding FROM l1_vec")) vmap.set(r.record_id,parse(r.embedding));
const cos=(a,b)=>{let d=0,na=0,nb=0;for(let i=0;i<a.length;i++){d+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];}return d/Math.sqrt(na*nb);};
const g=new Map();
for(const r of rows){ if(!r.source_message_ids) continue; if(!g.has(r.source_message_ids))g.set(r.source_message_ids,[]); g.get(r.source_message_ids).push(r); }
let ge095=0, bothAlive=0, oneDead=0, bothDead=0; const live=[];
for(const v of g.values()){
  if(v.length<2||v.length>12) continue;
  for(let i=0;i<v.length;i++)for(let j=i+1;j<v.length;j++){
    const a=vmap.get(v[i].record_id),b=vmap.get(v[j].record_id); if(!a||!b)continue;
    if(cos(a,b)<0.95) continue; ge095++;
    const de=!!(v[i].valid_end&&String(v[i].valid_end).length), df=!!(v[j].valid_end&&String(v[j].valid_end).length);
    if(!de&&!df){bothAlive++; if(live.length<6) live.push({a:v[i].record_id,at:v[i].created_time,b:v[j].record_id,bt:v[j].created_time,ta:String(v[i].content).slice(0,45)});}
    else if(de&&df) bothDead++; else oneDead++;
  }
}
console.log("PAIRS_GE095",ge095,"bothAlive",bothAlive,"oneSuperseded",oneDead,"bothSuperseded",bothDead);
console.log("LIVE_EX",JSON.stringify(live,null,0));
db.close();
