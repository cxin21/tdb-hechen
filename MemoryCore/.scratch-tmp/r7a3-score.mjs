
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const all=(s,...p)=>db.prepare(s).all(...p);
const now=Date.now();
const rows=all("SELECT record_id,created_time,significance,importance,priority,certainty,metadata_json FROM l1_records");
const lam=0.01, low=0.12, minAge=30;
let n30=0, below=0, minScore=1, minRow=null; const buckets={};
for(const r of rows){
  const t=new Date(r.created_time).getTime(); if(Number.isNaN(t)) continue;
  const age=(now-t)/86400000; if(age<minAge) continue; n30++;
  const sig=typeof r.significance==="number"?Math.min(Math.max(r.significance,0),1):0.5;
  const pri=typeof r.priority==="number"&&r.priority>=0?Math.min(r.priority/100,1):(r.priority===-1?1:0.5);
  const k=0.2; let f=1;
  if(typeof r.importance==="number"){const imp=Math.min(Math.max(r.importance,1),10); f=Math.min(Math.max(1+k*((imp-5.5)/4.5),1-k),1+k);}
  const decay=Math.exp(-lam*age);
  const score=Math.min(1, sig*pri*f*decay);
  if(score<minScore){minScore=score;minRow={id:r.record_id,age:age.toFixed(1),sig,pri,f,score:score.toFixed(4)};}
  if(score<low) below++;
  const b=Math.floor(score*10)/10; buckets[b]=(buckets[b]||0)+1;
}
console.log("age>=30d rows",n30,"belowThreshold",below);
console.log("minScore",minScore.toFixed(4),JSON.stringify(minRow));
console.log("BUCKETS",JSON.stringify(buckets));
console.log("SIG_DIST",JSON.stringify(all("SELECT sum(CASE WHEN significance IS NULL THEN 1 ELSE 0 END) nul, count(*) c, min(significance) mn, max(significance) mx FROM l1_records")));
// episodes referencing L1 ids
const eps=all("SELECT episode_id,evidence_json FROM soul_episodes LIMIT 400").filter(e=>e.evidence_json);
console.log("EP_WITH_EV",eps.length);
db.close();
