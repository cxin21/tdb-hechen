
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
// recount: rows with lastDrift.verdict=freeze and no matching ledger drift row
const rows = db.prepare("SELECT layer,item_id,state,meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND meta_json LIKE '%lastDrift%'").all(...T);
const led = db.prepare("SELECT item_id,at,action FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action='drift'").all(...T);
const key = new Set(led.map(r=>r.item_id+"|"+r.at));
let withDrift=0, freeze=0, freezeNoLedger=0, migrated=0, total=0;
for (const r of rows) {
  let m; try { m = JSON.parse(r.meta_json); } catch { continue; }
  const ld = m && m.lastDrift; if (!ld || !ld.verdict) continue;
  total++;
  if (typeof ld.migrated === "boolean") migrated++;
  if (ld.verdict === "freeze") { freeze++; if (!key.has(r.item_id+"|"+ld.at)) freezeNoLedger++; }
  if (ld.at) withDrift++;
}
console.log(JSON.stringify({total,freeze,freezeNoLedger,migrated,ledgerDriftRows:led.length}));
// self layer oscillation item current state
const s = db.prepare("SELECT item_id,state,weight,days_json,last_evidence_at,valid_to,meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND item_id='self:hx-47e2ffc59513'").all(...T);
console.log("self osc row:", JSON.stringify(s.map(x=>({...x, meta_json: undefined}))));
// ledger tail
const tail = db.prepare("SELECT at,layer,action,reason FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY at DESC LIMIT 5").all(...T);
console.log("ledger tail:", JSON.stringify(tail));
db.close();
