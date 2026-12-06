
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require=createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true,allowExtension:true});
require("sqlite-vec").load(db);
const all=(s,...p)=>db.prepare(s).all(...p);
const live=new Set(all("SELECT record_id FROM l1_records").map(r=>r.record_id));
const rows=all("SELECT record_id FROM l1_records WHERE created_time >= '2026-11-15' LIMIT 1200");
console.log("N",rows.length);
const knn=db.prepare("SELECT record_id, distance FROM l1_vec WHERE embedding MATCH ? AND k = 4");
const getv=db.prepare("SELECT embedding FROM l1_vec WHERE record_id=?");
const seen=new Set(); let p95=0,p99=0,p85=0; const ex=[];
let done=0;
for(const r of rows){
  const v=getv.get(r.record_id); if(!v) continue;
  done++;
  for(const n of knn.all(v.embedding)){
    if(n.record_id===r.record_id) continue;
    if(!live.has(n.record_id)) continue;
    const cos=1-n.distance; if(cos<0.85) continue;
    const key=[r.record_id,n.record_id].sort().join("|"); if(seen.has(key)) continue; seen.add(key);
    if(cos>=0.85) p85++;
    if(cos>=0.95){p95++; if(ex.length<8) ex.push([cos.toFixed(4),r.record_id,n.record_id]);}
    if(cos>=0.99) p99++;
  }
}
console.log("DONE",done,"bothLive>=0.85",p85,">=0.95",p95,">=0.99",p99);
console.log("EX",JSON.stringify(ex));
db.close();
