
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const all=(s,...p)=>db.prepare(s).all(...p);
const rows=all("SELECT item_id,layer,state,valid_from,valid_to,meta_json,evidence_json,origins_json,updated_at,created_at,text FROM soul_persona");
const groups={};
const samples=[];
for(const r of rows){
  const meta=r.meta_json?JSON.parse(r.meta_json):{};
  const vt=r.valid_to;
  if(!vt) continue;
  if(meta.supersededBy) continue;
  const key=r.state+"|"+(r.layer||"")+"|"+(meta.origin||meta.source||meta.writer||"?");
  groups[key]=(groups[key]||0)+1;
  let origins=[]; try{origins=JSON.parse(r.origins_json||"[]")}catch{}
  let ev=[]; try{ev=JSON.parse(r.evidence_json||"[]")}catch{}
  if(samples.length<6) samples.push({id:r.item_id,state:r.state,layer:r.layer,vt,metaKeys:Object.keys(meta),origins:origins.slice(0,3),evKinds:[...new Set(ev.map(e=>e.kind||e.type||typeof e))].slice(0,4)});
}
console.log("GROUPS",JSON.stringify(groups,null,0));
console.log("SAMPLES",JSON.stringify(samples,null,0));
// overall meta key freq among all rows
const mk={};
for(const r of rows){ let m={}; try{m=JSON.parse(r.meta_json||"{}")}catch{}; for(const k of Object.keys(m)) mk[k]=(mk[k]||0)+1; }
console.log("METAKEYS",JSON.stringify(mk));
db.close();
