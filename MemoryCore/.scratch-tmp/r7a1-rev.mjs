
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" };
const q = (sql,...a)=>db.prepare(sql).all(T.team,T.user,T.agent,...a);
console.log("REV_PER_ITEM", JSON.stringify(q("SELECT item_id, layer, COUNT(*) c, COUNT(DISTINCT evidence_json) de, MIN(at) f, MAX(at) l FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND reason LIKE '%→ active%' GROUP BY item_id ORDER BY c DESC LIMIT 12")));
console.log("EVID_OF_ONE", JSON.stringify(q("SELECT at, reason, evidence_json FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND reason LIKE '%→ active%' ORDER BY at DESC LIMIT 6").map(r=>({at:r.at, reason:String(r.reason).slice(0,40), ev:String(r.evidence_json||'').slice(0,90)}))));
console.log("LIFECYCLE_CNT", JSON.stringify(q("SELECT action, COUNT(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND (gates_json LIKE '%lifecycle%') GROUP BY action")));
console.log("DEGRADE_VS_FREEZE_NOW", JSON.stringify(q("SELECT layer, state, COUNT(*) c FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY layer, state")));
db.close();
