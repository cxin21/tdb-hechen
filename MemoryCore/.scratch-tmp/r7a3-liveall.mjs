
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require=createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec=require("sqlite-vec");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true,allowExtension:true});
sqliteVec.load(db);
const rows=db.prepare("SELECT record_id,content,source_message_ids sm,type FROM l1_records WHERE (valid_end IS NULL OR valid_end='') AND COALESCE(source_message_ids,'') NOT IN ('','[]')").all();
const groups=new Map();
for(const r of rows){ const k=r.sm; if(!groups.has(k))groups.set(k,[]); groups.get(k).push(r); }
const cos=(x,y)=>{const A=Float32Array.from(x),B=Float32Array.from(y);let d=0,a=0,b=0;for(let i=0;i<A.length;i++){d+=A[i]*B[i];a+=A[i]*A[i];b+=B[i]*B[i];}return d/Math.sqrt(a*b);};
let pairs=0,ge95=0,ge90=0,cand=0; const ex=[];
const vecOf=(id)=>{const r=db.prepare("SELECT embedding FROM l1_vec WHERE record_id=?").get(id); return r?r.embedding:null;};
for(const [k,g] of groups){ if(g.length<2) continue;
  for(let i=0;i<g.length;i++)for(let j=i+1;j<g.length;j++){
    if(g[i].record_id===g[j].record_id) continue;
    const a=vecOf(g[i].record_id), b=vecOf(g[j].record_id); if(!a||!b) continue;
    pairs++; const c=cos(a,b);
    if(c>=0.95){ge95++; if(ex.length<4) ex.push({cos:+c.toFixed(4),msg:String(k).slice(0,40),type:g[i].type,A:String(g[i].content).slice(0,95).replace(/\s+/g," "),B:String(g[j].content).slice(0,95).replace(/\s+/g," ")});} else if(c>=0.90) ge90++;
  }
}
console.log("GROUPS_WITH_2PLUS",[...groups.values()].filter(g=>g.length>1).length,"PAIRS",pairs,"GE95",ge95,"GE90_94",ge90);
for(const e of ex) console.log("EX",JSON.stringify(e));
db.close();
