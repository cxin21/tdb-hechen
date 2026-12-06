
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const one=(sql)=>db.prepare(sql).get(...T);
console.log("PERSONA_TOTAL", JSON.stringify(one("SELECT COUNT(*) c FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?")));
console.log("STATE_DIST", JSON.stringify(db.prepare("SELECT layer,state,COUNT(*) c FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY layer,state ORDER BY layer,state").all(...T)));
console.log("LEDGER", JSON.stringify(one("SELECT COUNT(*) c, MAX(at) mx FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=?")));
console.log("LEDGER_AFTER_1440", JSON.stringify(one("SELECT COUNT(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND at > '2026-11-20T14:40:00.000Z'")));
console.log("SNAP", JSON.stringify(one("SELECT COUNT(*) c, MAX(version) v, MAX(ts) mx FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=?")));
console.log("SNAP_AFTER_1500", JSON.stringify(db.prepare("SELECT id,ts,version FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? AND ts > '2026-11-20T15:00:00.000Z' ORDER BY ts").all(...T)));
const z = db.prepare("SELECT COUNT(*) c FROM soul_persona WHERE (state='active' OR state='degraded') AND valid_to IS NOT NULL AND valid_to<>''").get();
console.log("ZOMBIES_ALL", JSON.stringify(z));
db.close();
