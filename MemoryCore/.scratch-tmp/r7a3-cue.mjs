
import { DatabaseSync } from "node:sqlite";
const { classifyContentCardinality } = await import("file:///D:/TDB/td-agemem/MemoryCore/src/core/record/cardinality.ts");
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const rows=db.prepare(`SELECT DISTINCT s.content c FROM l1_links l JOIN l1_records s ON s.record_id=l.source_id WHERE l.type='similar' AND l.strength=1 LIMIT 1200`).all();
const ctx=(t,cue)=>{const i=t.toLowerCase().indexOf(cue.toLowerCase()); return i<0?"(cjk/other)":t.slice(Math.max(0,i-28),i+cue.length+28).replace(/\s+/g," ");};
const byCue={};
for(const r of rows){ const v=classifyContentCardinality(String(r.c)); const cue=v.reason.replace(/^content-/,"");
  if(!byCue[cue]) byCue[cue]={n:0,samples:[]}; byCue[cue].n++;
  if(byCue[cue].samples.length<2) byCue[cue].samples.push(ctx(String(r.c),cue.replace("multi-cue:","")));
}
console.log("ROWS",rows.length);
for(const k of ["multi-cue:recall","multi-cue:ready","multi-cue:is","multi-cue:use","multi-cue:found","multi-cue:plan","multi-cue:计划"]) if(byCue[k]) console.log(k,"n="+byCue[k].n,JSON.stringify(byCue[k].samples));
db.close();
