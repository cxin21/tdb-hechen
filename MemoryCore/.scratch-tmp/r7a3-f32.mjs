
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require=createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec=require("sqlite-vec");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true,allowExtension:true});
sqliteVec.load(db);
const raw=db.prepare("SELECT embedding FROM l1_vec WHERE record_id=?").get("m_1794279683980_33d5cc4a");
const e=raw.embedding;
console.log("TYPE",Object.prototype.toString.call(e),"BYTES",e.byteLength??e.length,"CTOR",e.constructor?.name);
function toVec(v){ if(v instanceof Uint8Array||Buffer.isBuffer(v)){ const buf=Buffer.from(v.buffer? v.buffer:v, v.byteOffset??0, v.byteLength??v.length??0); const f=new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength/4)); return f;} return Float32Array.from(v); }
const f1=toVec(e); console.log("FLOAT_DIMS",f1.length,"SAMPLE",f1[0].toFixed(4),f1[1].toFixed(4),f1[2047]?.toFixed(4));
const cos=(x,y)=>{let d=0,a=0,b=0;for(let i=0;i<x.length;i++){d+=x[i]*y[i];a+=x[i]*x[i];b+=y[i]*y[i];}return d/Math.sqrt(a*b);};
console.log("SELF_COS",cos(f1,f1));
const rows=db.prepare("SELECT record_id,session_id,type,substr(content,1,70) c FROM l1_records WHERE (valid_end IS NULL OR valid_end='')").all();
const vecCache=new Map(); const vec=(id)=>{if(vecCache.has(id))return vecCache.get(id); const r=db.prepare("SELECT embedding FROM l1_vec WHERE record_id=?").get(id); const v=r?toVec(r.embedding):null; vecCache.set(id,v); return v;};
const bySess=new Map(); for(const r of rows){const k=String(r.session_id||""); if(!bySess.has(k))bySess.set(k,[]); bySess.get(k).push(r);}
let pairs=0,g82=0,g90=0,g95=0; const top=[];
for(const [sess,g] of bySess){ if(g.length<2) continue;
  for(let i=0;i<g.length;i++){ const vi=vec(g[i].record_id);
    for(let j=i+1;j<g.length;j++){ const vj=vec(g[j].record_id); if(!vi||!vj)continue; pairs++;
      const c=cos(vi,vj);
      if(c>=0.95)g95++; else if(c>=0.90)g90++; else if(c>=0.82)g82++;
      if(c>=0.90) top.push({c:+c.toFixed(4),t:g[i].type+"|"+g[j].type,s:String(g[i].data??sess).slice(0,12),A:g[i].record_id,B:g[j].record_id});
    } }
}
console.log("PAIRS",pairs,"GE082",g82,"GE090",g90,"GE095",g95);
top.sort((x,y)=>y.c-x.c);
for(const t of top.slice(0,8)) console.log("TOP",JSON.stringify(t));
db.close();
