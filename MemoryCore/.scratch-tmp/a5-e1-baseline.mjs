import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
const p1="D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db1.db";
const p2="D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db";
const d1=new DatabaseSync(p1,{readOnly:true}), d2=new DatabaseSync(p2,{readOnly:true});
const cols=Object.keys(d1.prepare("select * from soul_persona limit 1").get());
console.log("persona_cols", cols.join(","));
const q=(d,s,...pr)=>{try{return d.prepare(s).all(...pr);}catch(e){return [{ERR:String(e).slice(0,100)}];}};
const r1=q(d1,"select item_id,state,weight,valid_to,text from soul_persona order by item_id");
const r2=q(d2,"select item_id,state,weight,valid_to,text from soul_persona order by item_id");
console.log("rows", r1.length, r2.length);
const id1=r1.map(r=>r.item_id), id2=r2.map(r=>r.item_id);
console.log("ids_equal", JSON.stringify(id1)===JSON.stringify(id2));
let diff=0, samples=[];
for(const a of r1){ const b=r2.find(x=>x.item_id===a.item_id); if(!b){diff++;continue;}
  for(const k of ["state","weight","valid_to","text"]){ if(String(a[k])!==String(b[k])){ diff++; if(samples.length<3) samples.push([a.item_id,k,String(a[k]).slice(0,40),String(b[k]).slice(0,40)]); } } }
console.log("field_diffs", diff, JSON.stringify(samples));
const sn1=q(d1,"select count(*) c from soul_snapshots"), sn2=q(d2,"select count(*) c from soul_snapshots");
console.log("snapshots", JSON.stringify(sn1), JSON.stringify(sn2));
const lg1=q(d1,"select count(*) c from soul_ledger"), lg2=q(d2,"select count(*) c from soul_ledger");
console.log("ledger", JSON.stringify(lg1), JSON.stringify(lg2));
const t1=q(d1,"select axis_json,seed_state_json from soul_trait_state"), t2=q(d2,"select axis_json,seed_state_json from soul_trait_state");
console.log("trait_equal", JSON.stringify(t1)===JSON.stringify(t2), JSON.stringify(t1).slice(0,160));
// baseline scope audit
const base=JSON.parse(fs.readFileSync("D:/TDB/td-agemem/MemoryCore/typecheck-baseline.json","utf8"));
const groups=Object.entries(base.groups??{});
const outOfScope=groups.filter(([k])=>{const f=k.split("\u0000")[0]; return !f.startsWith("src/")||f.startsWith("src/cli/");});
let sum=0; for(const [k,v] of outOfScope) sum+=Number(v);
console.log("baseline_total", base.total, "groups", groups.length, "outOfScopeGroups", outOfScope.length, "outOfScopeErrors", sum, JSON.stringify(outOfScope));
