
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
const require=createRequire("D:/TDB/td-agemem/MemoryCore/package.json");
const sqliteVec=require("sqlite-vec");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true,allowExtension:true});
sqliteVec.load(db);
const all=(s,...p)=>db.prepare(s).all(...p);
console.log("CONTENTS");
for(const id of ["m_1794284660134_58cc914d","m_1794199399896_f39839c8"]){
  const r=all("SELECT record_id,content,metadata_json,source_message_ids FROM l1_records WHERE record_id=?",id)[0];
  console.log(JSON.stringify(r).slice(0,1200));
}
// KNN census on the busiest sessions
const sessions=all("SELECT session_key,count(*) c FROM l1_records WHERE session_key!='' GROUP BY session_key ORDER BY c DESC LIMIT 6");
console.log("SESSIONS",JSON.stringify(sessions));
const ids=[];
for(const s of sessions){ for(const r of all("SELECT record_id FROM l1_records WHERE session_key=? LIMIT 400",s.session_key)) ids.push(r.record_id); }
console.log("IDS",ids.length);
const knn=db.prepare("SELECT record_id, distance FROM l1_vec WHERE embedding MATCH ? AND k = 6");
const getVec=db.prepare("SELECT embedding FROM l1_vec WHERE record_id=?");
const live=new Set(all("SELECT record_id FROM l1_records").map(r=>r.record_id));
const arch=new Set(all("SELECT record_id FROM l1_archive").map(r=>r.record_id));
const seen=new Set(); let pairs95=0, pairs99=0, bothLive95=0, bothLive99=0; const ex=[];
for(const id of ids){
  const v=getVec.get(id); if(!v) continue;
  for(const n of knn.all(v.embedding)){
    if(n.record_id===id) continue;
    const cos=1-n.distance;
    if(cos<0.95) continue;
    const key=[id,n.record_id].sort().join("|");
    if(seen.has(key)) continue; seen.add(key);
    pairs95++;
    if(cos>=0.99) pairs99++;
    const bl=live.has(id)&&live.has(n.record_id);
    if(bl){ bothLive95++; if(cos>=0.99) bothLive99++; if(ex.length<6) ex.push([cos.toFixed(4),id,n.record_id]); }
  }
}
console.log("PAIRS>=0.95",pairs95,">=0.99",pairs99,"bothLive>=0.95",bothLive95,"bothLive>=0.99",bothLive99);
console.log("EX",JSON.stringify(ex));
db.close();
