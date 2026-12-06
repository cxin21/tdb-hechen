
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" };
const q = (sql, ...a) => db.prepare(sql).all(T.team,T.user,T.agent,...a);
console.log("REVIVE_REASONS", JSON.stringify(q("SELECT action, substr(reason,1,28) r, COUNT(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND (reason LIKE '%frozen → active%' OR reason LIKE '%degraded → active%' OR reason LIKE '%→ frozen%' OR reason LIKE '%→ degraded%') GROUP BY action, r ORDER BY c DESC").slice(0,20)));
console.log("LIFECYCLE_ROWS", JSON.stringify(q("SELECT at, layer, item_id, action, substr(reason,1,60) reason FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND gates_json LIKE '%lifecycle%' ORDER BY at DESC LIMIT 25")));
console.log("REVIVE_FLIPS", JSON.stringify(q("SELECT item_id, layer, COUNT(*) c, MIN(at) f, MAX(at) l FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND reason LIKE '%frozen → active%' GROUP BY item_id HAVING c>1 ORDER BY c DESC LIMIT 15")));
console.log("FREEZE_FLIPS", JSON.stringify(q("SELECT item_id, layer, COUNT(*) c, MIN(at) f, MAX(at) l FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND reason LIKE '%→ frozen%' GROUP BY item_id HAVING c>1 ORDER BY c DESC LIMIT 15")));
db.close();
