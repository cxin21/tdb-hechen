import { DatabaseSync } from "node:sqlite";
const db=new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/r41-db2.db",{readOnly:true});
const q=(s,...p)=>db.prepare(s).all(...p);
const rows=q("select at,item_id,reason,before_json from soul_ledger where action='drift' order by at");
const byAxis={};
for(const r of rows){
  const ax=r.item_id.replace("trait:","");
  const b=Number((/state=(-?[0-9.]+)/.exec(r.before_json||"")||[])[1]);
  const d=Number((/Δ(-?[0-9.]+)/.exec(r.reason||"")||[])[1]);
  (byAxis[ax] ??= {n:0,sumStated:0,before:[],stated:[]});
  byAxis[ax].n++; byAxis[ax].sumStated+=d; byAxis[ax].before.push({at:r.at.slice(0,10),v:b}); byAxis[ax].stated.push(d);
}
const seed=JSON.parse(q("select seed_state_json s from soul_trait_state")[0].s);
const final=JSON.parse(q("select axis_json s from soul_trait_state")[0].s);
const AXES=["warmth","agency","rigor","openness","stability","boundary"];
for(const [ax,v] of Object.entries(byAxis)){
  const i=AXES.indexOf(ax);
  const from=v.before[0].v, to=final[i];
  const lastBefore=v.before.at(-1).v;
  console.log(ax, "rows",v.n, "statedSum",Number(v.sumStated.toFixed(4)), "seed",seed[i], "firstBefore",from, "lastBefore",lastBefore, "final",to,
    "actualFromSeed",Number((to-seed[i]).toFixed(4)), "gapLastTick",Number((to-lastBefore).toFixed(4)));
}
console.log("axesNoRows", AXES.filter(a=>!byAxis[a]).map(a=>[a,"seed="+seed[AXES.indexOf(a)],"final="+final[AXES.indexOf(a)],"delta="+Number((final[AXES.indexOf(a)]-seed[AXES.indexOf(a)]).toFixed(4))]));
