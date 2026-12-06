
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);
console.log("=== C6. self:hx-47e2ffc59513 full oscillation hash/state ===");
for (const r of q("SELECT at, action, substr(before_hash,1,10) bh, substr(after_hash,1,10) ah, substr(reason,1,80) rs FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id='self:hx-47e2ffc59513' ORDER BY at LIMIT 14",T.team_id,T.user_id,T.agent_id))
  console.log(r.at.slice(5,19), r.action.padEnd(9), (r.bh||"null")+" -> "+r.ah, "|", r.rs);
console.log("noopCount=", q("SELECT count(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id='self:hx-47e2ffc59513' AND before_hash IS NOT NULL AND before_hash=after_hash",T.team_id,T.user_id,T.agent_id)[0].c);
console.log("\n=== C7. distinct before/after per action ===");
for (const a of ["drift","update"]) console.log(a, JSON.stringify(q("SELECT count(*) n, count(distinct before_hash) db, count(distinct after_hash) da, count(distinct evidence_json) dev FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id='self:hx-47e2ffc59513' AND action=?",T.team_id,T.user_id,T.agent_id,a)[0]));
console.log("\n=== C8. how many persona items show this oscillation shape (drift>=5 & distinctEvidence=1) ===");
const agg = q(`SELECT item_id, layer, action, count(*) n, count(distinct evidence_json) dev FROM soul_ledger
  WHERE team_id=? AND user_id=? AND agent_id=? AND action IN ('drift','update') GROUP BY item_id, action HAVING n>=5 AND dev=1 ORDER BY n DESC LIMIT 20`,T.team_id,T.user_id,T.agent_id);
console.log("count="+agg.length); for(const a of agg) console.log(a.layer, a.action, a.item_id, "n="+a.n, "dev="+a.dev);
console.log("\n=== C9. same query but dev>=3 (healthy) count ===");
console.log(q(`SELECT layer, action, count(*) items FROM (SELECT item_id, layer, action, count(*) n, count(distinct evidence_json) dev FROM soul_ledger
  WHERE team_id=? AND user_id=? AND agent_id=? AND action IN ('drift','update') GROUP BY item_id, action HAVING n>=5 AND dev>=3) GROUP BY layer, action`,T.team_id,T.user_id,T.agent_id));
db.close();
