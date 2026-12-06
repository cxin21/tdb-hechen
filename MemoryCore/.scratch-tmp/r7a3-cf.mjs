
import { DatabaseSync } from "node:sqlite";
const { classifyContentCardinality } = await import("file:///D:/TDB/td-agemem/MemoryCore/src/core/record/cardinality.ts");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const rows=db.prepare(`SELECT l.source_id, l.target_id, s.content sc, t.valid_end tv, s.valid_end sv FROM l1_links l JOIN l1_records s ON s.record_id=l.source_id JOIN l1_records t ON t.record_id=l.target_id WHERE l.type='similar' AND l.strength=1`).all();
const stat={alive:{multi:0,single:0},dead:{multi:0,single:0}};
const cueAlive={}, cueDead={};
for(const r of rows){ const v=classifyContentCardinality(String(r.sc||"")); const k=(r.tv===null||r.tv==="")?"alive":"dead";
  stat[k][v.cardinality]=(stat[k][v.cardinality]||0)+1;
  const cue=v.reason.replace(/^content-/,""); const m=(k==="alive"?cueAlive:cueDead); m[cue]=(m[cue]||0)+1; }
console.log("STRENGTH1_EDGES",rows.length,JSON.stringify(stat));
const top=(o)=>Object.entries(o).sort((a,b)=>b[1]-a[1]).slice(0,8).map(([k,v])=>k+"="+v).join(", ");
console.log("CUE_ALIVE",top(cueAlive)); console.log("CUE_DEAD",top(cueDead));
const pAlive=stat.alive.multi/(stat.alive.multi+stat.alive.single), pDead=stat.dead.multi/(stat.dead.multi+stat.dead.single);
console.log("MULTI_RATE_ALIVE",pAlive.toFixed(4),"MULTI_RATE_DEAD",pDead.toFixed(4));
db.close();
