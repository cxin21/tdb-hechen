
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require=createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec=require("sqlite-vec");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true,allowExtension:true});
sqliteVec.load(db);
const toVec=(v)=>{const b=Buffer.from(v.buffer??v,v.byteOffset??0,v.byteLength??v.length);return new Float32Array(b.buffer,b.byteOffset,Math.floor(b.byteLength/4));};
const cos=(x,y)=>{let d=0,a=0,b=0;for(let i=0;i<x.length;i++){d+=x[i]*y[i];a+=x[i]*x[i];b+=y[i]*y[i];}return d/Math.sqrt(a*b);};
const rows=db.prepare("SELECT record_id,session_id,type,content,created_time FROM l1_records WHERE (valid_end IS NULL OR valid_end='')").all();
const bySess=new Map(); for(const r of rows){const k=String(r.session_id||""); if(!bySess.has(k))bySess.set(k,[]); bySess.get(k).push(r);}
const vc=new Map(); const vec=(id)=>{if(vc.has(id))return vc.get(id);const r=db.prepare("SELECT embedding FROM l1_vec WHERE record_id=?").get(id);const v=r?toVec(r.embedding):null;vc.set(id,v);return v;};
const edge=db.prepare("SELECT type,strength,created_at FROM l1_links WHERE (source_id=? AND target_id=?) OR (source_id=? AND target_id=?)");
const buckets={mergeEdge:0,evolveEdge:0,conflictEdge:0,noEdge:0}; const ex={merge:[],none:[]};
for(const [sess,g] of bySess){ if(g.length<2)continue;
  for(let i=0;i<g.length;i++){const vi=vec(g[i].record_id);
    for(let j=i+1;j<g.length;j++){const vj=vec(g[j].record_id); if(!vi||!vj)continue; const c=cos(vi,vj); if(c<0.95)continue;
      const es=edge.all(g[i].record_id,g[j].record_id,g[j].record_id,g[i].record_id);
      if(es.length===0){buckets.noEdge++; if(ex.none.length<3)ex.none.push({c:+c.toFixed(3),A:g[i].record_id,B:g[j].record_id,ca:g[i].created_time,cb:g[j].created_time,a:String(g[i].content).slice(0,80).replace(/\s+/g," "),b:String(g[j].content).slice(0,80).replace(/\s+/g," ")});}
      else for(const e of es){ if(e.type==="similar"&&Number(e.strength)===1){buckets.mergeEdge++; if(ex.merge.length<2)ex.merge.push({c:+c.toFixed(3),A:g[i].record_id,B:g[j].record_id,a:String(g[i].content).slice(0,70).replace(/\s+/g," ")});} else if(e.type==="evolve")buckets.evolveEdge++; else if(e.type==="conflict")buckets.conflictEdge++; else buckets.noEdge++; }
    }}
}
console.log("GE95_EDGE_BUCKETS",JSON.stringify(buckets));
for(const e of ex.merge) console.log("MERGE",JSON.stringify(e));
for(const e of ex.none) console.log("NOEDGE",JSON.stringify(e));
db.close();
