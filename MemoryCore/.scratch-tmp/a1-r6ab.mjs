
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q=(s,...p)=>db.prepare(s).all(...p);
console.log("=== drift_hold_declared rows (prod) ===");
for (const r of q("SELECT at, layer, item_id, substr(reason,1,60) rsn FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND gates_json LIKE '%drift_hold_declared%' ORDER BY at DESC LIMIT 12",...T)) console.log(r.at, r.layer, r.item_id.slice(0,26), "|", r.rsn);
console.log("count:", q("SELECT count(*) c, min(at) mn, max(at) mx FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND gates_json LIKE '%drift_hold_declared%'",...T)[0]);
console.log("\n=== recent drift ledger rows (prod, any layer) ===");
for (const r of q("SELECT at, layer, item_id, action, gates_json FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action='drift' ORDER BY at DESC LIMIT 10",...T)) console.log(r.at, r.layer, r.item_id.slice(0,26), r.gates_json);
console.log("\n=== last drift row per layer ===");
for (const r of q("SELECT layer, max(at) mx, count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action='drift' GROUP BY layer",...T)) console.log(r.layer, "c="+r.c, r.mx);
db.close();
