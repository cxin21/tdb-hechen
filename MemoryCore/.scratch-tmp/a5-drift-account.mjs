import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db",{readOnly:true});
const q=(s,...p)=>db.prepare(s).all(...p);
const rows=q("select at,item_id,reason,before_json,gates_json from soul_ledger where action='drift' and item_id='trait:agency' order by at");
console.log("agency_rows", rows.length);
let cmp=[];
for(let i=0;i<rows.length;i++){
  const m=/state=(-?[0-9.]+)/.exec(rows[i].before_json||"");
  const d=/Δ(-?[0-9.]+)/.exec(rows[i].reason||"");
  cmp.push({at:rows[i].at.slice(0,10), before:m?Number(m[1]):null, statedDelta:d?Number(d[1]):null, gates:(rows[i].gates_json||"").slice(0,40)});
}
console.log(JSON.stringify(cmp.slice(0,6)));
// actual change between consecutive ticks
const gaps=[];
for(let i=1;i<cmp.length;i++){ if(cmp[i].before!=null&&cmp[i-1].before!=null){ gaps.push({from:cmp[i-1].before,to:cmp[i].before,actual:Number((cmp[i].before-cmp[i-1].before).toFixed(4)),stated:cmp[i].statedDelta}); } }
console.log("gaps", JSON.stringify(gaps.slice(0,8)));
const allRows=q("select item_id, count(*) c from soul_ledger where action='drift' group by item_id");
console.log("drift_by_item", JSON.stringify(allRows));
const state=q("select axis_json from soul_trait_state")[0].axis_json;
console.log("state", state);
