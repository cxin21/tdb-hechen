
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const req = createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec = req("sqlite-vec");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true, allowExtension: true });
sqliteVec.load(db);
const { classifyContentCardinality } = await import("file:///D:/TDB/td-agemem/MemoryCore/src/core/record/cardinality.ts");
const toVec=(v)=>{const b=Buffer.from(v.buffer??v, v.byteOffset??0, v.byteLength??v.length); return new Float32Array(b.buffer, b.byteOffset, Math.floor(b.byteLength/4));};
const cos=(a,b)=>{let s=0,na=0,nb=0;for(let i=0;i<a.length;i++){s+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];}return s/(Math.sqrt(na)*Math.sqrt(nb));};
const rows = db.prepare("SELECT r.record_id,r.content,r.session_id,r.valid_end,v.embedding FROM l1_records r JOIN l1_vec v ON v.record_id=r.record_id").all();
const bySess=new Map();
for(const r of rows){const k=r.session_id||""; if(!bySess.has(k))bySess.set(k,[]); bySess.get(k).push(r);}
let total=0, bothAlive=0, oneDead=0, bothDead=0, aliveMulti=0;
const cueCount={};
for(const arr of bySess.values()){for(let i=0;i<arr.length;i++)for(let j=i+1;j<arr.length;j++){
  const c=cos(toVec(arr[i].embedding),toVec(arr[j].embedding)); if(c<0.95) continue;
  total++;
  const a=!arr[i].valid_end, b=!arr[j].valid_end;
  if(a&&b){ bothAlive++;
    const cl=classifyContentCardinality(arr[i].content);
    if(cl.cardinality==="multi"){aliveMulti++; const k=cl.reason||"?"; cueCount[k]=(cueCount[k]||0)+1;}
  } else if(!a&&!b) bothDead++; else oneDead++;
}}
console.log("ALL_ROWS",rows.length,"GE95_TOTAL",total,"BOTH_ALIVE",bothAlive,"ONE_DEAD",oneDead,"BOTH_DEAD",bothDead);
console.log("BOTH_ALIVE_SRC_MULTI",aliveMulti,"SINGLE",bothAlive-aliveMulti);
console.log("CUES",JSON.stringify(Object.entries(cueCount).sort((x,y)=>y[1]-x[1]).slice(0,12)));
