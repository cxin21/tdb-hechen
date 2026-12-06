
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q=(s,...p)=>db.prepare(s).all(...p);
const rows = q("SELECT layer,item_id,state,weight,days_json,meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?",...T);
let anyRow=0, noRow=0, noRowList=[];
for (const r of rows) {
  let m={}; try{m=JSON.parse(r.meta_json||"{}");}catch{}
  const ld=m.lastDrift; if(!ld||ld.verdict!=="freeze") continue;
  if (r.layer==="boundary"||r.layer==="values"||r.layer==="narrative") continue;
  const any = q("SELECT action FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=? AND at=?",...T,r.item_id,ld.at);
  if (any.length>0) anyRow++; else { noRow++; noRowList.push(r.layer+":"+r.item_id+" state="+r.state+" track="+ld.track+" at="+ld.at); }
}
console.log("non-declared freeze-verdict items: anyLedgerRowAt="+anyRow+" noRowAt="+noRow);
console.log(noRowList.join("\n"));
console.log("\n=== self item days_json ===");
for (const r of q("SELECT item_id, days_json, state, weight FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=?",...T,"self:hx-47e2ffc59513"))
  console.log(r.item_id, "days="+r.days_json, r.state, r.weight);
console.log("\n=== ledgers at 2026-11-18T23:42:27.808Z (all items, count) ===");
console.log(JSON.stringify(q("SELECT action, count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND at=? GROUP BY action",...T,"2026-11-18T23:42:27.808Z")));
console.log("\n=== drift rows at that at, by layer ===");
console.log(JSON.stringify(q("SELECT layer, action, count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND at=? AND action='drift' GROUP BY layer",...T,"2026-11-18T23:42:27.808Z")));
db.close();
