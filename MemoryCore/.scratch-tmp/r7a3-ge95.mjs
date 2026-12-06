
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require=createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec=require("sqlite-vec");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true,allowExtension:true});
sqliteVec.load(db);
const rows=db.prepare("SELECT record_id,content,session_id,created_time,source_message_ids FROM l1_records WHERE (valid_end IS NULL OR valid_end='')").all();
const bySess=new Map();
for(const r of rows){ const k=String(r.session_id||""); if(!bySess.has(k))bySess.set(k,[]); bySess.get(k).push(r); }
const vecOf=(id)=>{const r=db.prepare("SELECT embedding FROM l1_vec WHERE record_id=?").get(id); return r?r.embedding:null;};
const cos=(x,y)=>{const A=Float32Array.from(x),B=Float32Array.from(y);let d=0,a=0,b=0;for(let i=0;i<A.length;i++){d+=A[i]*B[i];a+=A[i]*A[i];b+=B[i]*B[i];}return d/Math.sqrt(a*b);};
const hits=[];
for(const [sess,g] of bySess){ if(g.length<2||g.length>800) continue;
  const vecs=g.map(r=>vecOf(r.record_id));
  for(let i=0;i<g.length;i++){ if(!vecs[i])continue;
    for(let j=i+1;j<g.length;j++){ if(!vecs[j])continue;
      const c=cos(vecs[i],vecs[j]);
      if(c>=0.95) hits.push({c:+c.toFixed(4),sess:sess.slice(0,18),A:g[i].record_id,B:g[j].record_id,msgEq:String(g[i].source_message_ids)===String(g[j].source_message_ids),ta:String(g[i].content).slice(0,80).replace(/\s+/g," "),tb:String(g[j].content).slice(0,80).replace(/\s+/g," "),ca:g[i].created_time,cb:g[j].created_time});
    } }
}
console.log("LIVE_DISTINCT_PAIRS_GE95",hits.length);
hits.sort((x,y)=>y.c-x.c);
for(const h of hits.slice(0,10)) console.log("HIT",JSON.stringify(h));
db.close();
