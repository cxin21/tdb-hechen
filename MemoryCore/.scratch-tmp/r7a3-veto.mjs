
import { DatabaseSync } from "node:sqlite";
const { classifyContentCardinality } = await import("file:///D:/TDB/td-agemem/MemoryCore/src/core/record/cardinality.ts");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const rows = db.prepare("SELECT record_id,content,valid_end,created_time,type FROM l1_records").all();
const m = new Map(rows.map(r=>[r.record_id,r]));
const edges = db.prepare("SELECT source_id,target_id,created_at FROM l1_links WHERE type='similar' AND strength=1").all();
let srcMulti=0, srcSingle=0, singleTargetAlive=0, singleTargetDead=0, srcMissing=0, deadSrcSingleTargetAlive=0;
const ex=[];
for(const e of edges){
  const s=m.get(e.source_id); const t=m.get(e.target_id);
  if(!s||!t){srcMissing++; continue;}
  const cl=classifyContentCardinality(s.content);
  if(cl.cardinality==="multi"){srcMulti++; continue;}
  srcSingle++;
  const tAlive = !t.valid_end;
  if(tAlive){ singleTargetAlive++; if(!s.valid_end) deadSrcSingleTargetAlive++;
    if(ex.length<6) ex.push({c_at:e.created_at,src:e.source_id,srcAlive:!s.valid_end,tgt:e.target_id,tgtType:t.type,tgtCreated:t.created_time,reason:cl.reason}); }
  else singleTargetDead++;
}
console.log(JSON.stringify({EDGES:edges.length,srcMulti,srcSingle,singleTargetAlive,singleTargetDead,srcMissing,srcAlive_singleTargetAlive:deadSrcSingleTargetAlive}));
for(const x of ex) console.log("EX",JSON.stringify(x));
