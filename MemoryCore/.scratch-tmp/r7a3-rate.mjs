
import { DatabaseSync } from "node:sqlite";
const { classifyContentCardinality } = await import("file:///D:/TDB/td-agemem/MemoryCore/src/core/record/cardinality.ts");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const all = db.prepare("SELECT record_id, content FROM l1_records WHERE valid_end IS NULL OR valid_end=''").all();
let multi=0; for(const r of all) if(classifyContentCardinality(r.content).cardinality==="multi") multi++;
console.log("ALL_LIVE",all.length,"MULTI",multi,"RATE",(multi/all.length).toFixed(4));
const srcIds = db.prepare("SELECT DISTINCT source_id FROM l1_links WHERE type='similar' AND strength=1").all().map(r=>r.source_id);
const live = new Set(all.map(r=>r.record_id));
const byId = new Map(all.map(r=>[r.record_id,r.content]));
let m2=0,n2=0; const cues={};
for(const id of srcIds){ const c=byId.get(id); if(c===undefined) continue; n2++; const cl=classifyContentCardinality(c); if(cl.cardinality==="multi"){m2++; const k=cl.reason||"?"; cues[k]=(cues[k]||0)+1;} }
console.log("MERGE_SRC_LIVE",n2,"MULTI",m2,"RATE",n2?(m2/n2).toFixed(4):"na");
console.log("TOP_CUES",JSON.stringify(Object.entries(cues).sort((a,b)=>b[1]-a[1]).slice(0,10)));
const singleSrc = srcIds.filter(id=>{const c=byId.get(id); return c!==undefined && classifyContentCardinality(c).cardinality!=="multi";});
console.log("SINGLE_MERGE_SRC",singleSrc.length);
