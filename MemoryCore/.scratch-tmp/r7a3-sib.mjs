
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const req = createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec = req("sqlite-vec");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true, allowExtension: true });
sqliteVec.load(db);
const toVec=(v)=>{const b=Buffer.from(v.buffer??v, v.byteOffset??0, v.byteLength??v.length); return new Float32Array(b.buffer, b.byteOffset, Math.floor(b.byteLength/4));};
const cos=(a,b)=>{let s=0,na=0,nb=0;for(let i=0;i<a.length;i++){s+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];}return s/(Math.sqrt(na)*Math.sqrt(nb));};
const live = db.prepare("SELECT r.record_id,r.content,v.embedding FROM l1_records r JOIN l1_vec v ON v.record_id=r.record_id WHERE r.valid_end IS NULL OR r.valid_end=''").all();
const liveIds=new Set(live.map(r=>r.record_id));
const liveMap=new Map(live.map(r=>[r.record_id,r]));
const arch=new Set(db.prepare("SELECT record_id FROM l1_archive").all().map(r=>r.record_id));
const edges=db.prepare("SELECT source_id,target_id FROM l1_links WHERE type='similar' AND strength=1").all();
// group live sources by shared (archived) target
const byT=new Map();
for(const e of edges){ if(!liveIds.has(e.source_id)) continue; if(!byT.has(e.target_id)) byT.set(e.target_id,new Set()); byT.get(e.target_id).add(e.source_id); }
let multiTargets=0, siblingPairs=0, siblingGe95=0, siblingGe82=0, ex=[];
for(const [t,srcs] of byT){ if(srcs.size<2) continue; multiTargets++;
  const arr=[...srcs].map(id=>liveMap.get(id));
  for(let i=0;i<arr.length;i++)for(let j=i+1;j<arr.length;j++){ siblingPairs++;
    const c=cos(toVec(arr[i].embedding),toVec(arr[j].embedding));
    if(c>=0.82) siblingGe82++; if(c>=0.95) siblingGe95++;
    if(c>=0.95 && ex.length<4) ex.push({c:+c.toFixed(4),target:t,a:arr[i].record_id,b:arr[j].record_id,aTxt:arr[i].content.slice(0,50),bTxt:arr[j].content.slice(0,50)});
  }
}
console.log(JSON.stringify({LIVE:live.length,EDGES:edges.length,SHARED_TARGETS:multiTargets,SIBLING_PAIRS:siblingPairs,GE082:siblingGe82,GE095:siblingGe95}));
for(const e of ex) console.log("EX",JSON.stringify(e));
