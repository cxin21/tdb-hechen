
import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/data/vectors.db",{readOnly:true});
const all=(s,...p)=>db.prepare(s).all(...p);
const rows=all("SELECT item_id,layer,state,valid_to,meta_json FROM soul_persona WHERE valid_to IS NOT NULL AND valid_to<>''");
const day={};
for(const r of rows){let m={};try{m=JSON.parse(r.meta_json||"{}")}catch{};
  const d=String(r.valid_to).slice(0,10); const k=d+"|"+(m.supersededBy?"succ":"NOsucc");
  day[k]=(day[k]||0)+1;}
console.log("BY_DAY",JSON.stringify(Object.entries(day).sort()));
const pp=all("SELECT item_id,state,valid_to,meta_json FROM soul_persona WHERE item_id LIKE '%2717f18fed4f%'");
console.log("PP_TARGET",JSON.stringify(pp.map(p=>({id:p.item_id,state:p.state,vt:p.valid_to,succ:JSON.parse(p.meta_json||"{}").supersededBy||null}))));
// profile-origin rows only: state/layer/vt/succ
const prof=rows.filter(r=>{try{const m=JSON.parse(r.meta_json||"{}");return m.source==="person-profile"||!!m.profileField}catch{return false}});
console.log("PROFILE_ROWS_WITH_VT",prof.length,JSON.stringify(prof.map(r=>({id:r.item_id,st:r.state,vt:r.valid_to,succ:JSON.parse(r.meta_json||"{}").supersededBy||null})).slice(0,12)));
db.close();
