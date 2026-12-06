
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const q=(s,...p)=>db.prepare(s).all(...p);
console.log("persona rows updated since 2026-11-20T10:25:", JSON.stringify(q("SELECT layer, count(*) c, max(updated_at) mx FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND updated_at>=? GROUP BY layer",...T,"2026-11-20T10:25")));
console.log("last ledger rows (any action):");
for (const r of q("SELECT at, layer, action, item_id FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY at DESC LIMIT 6",...T)) console.log(r.at, r.layer, r.action, String(r.item_id).slice(0,30));
console.log("snapshot count since 10:25:", JSON.stringify(q("SELECT count(*) c, min(version) mn, max(version) mx FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? AND ts>=?",...T,"2026-11-20T10:25")));
db.close();
