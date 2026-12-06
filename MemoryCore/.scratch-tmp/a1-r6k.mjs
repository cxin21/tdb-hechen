
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);
console.log("=== J1. days_json for oscillating self items ===");
for (const id of ["self:hx-47e2ffc59513","self:hx-da9fadc40f97","self:hx-a4fef76e27bb","self:hx-ddd7919fd352"]) {
  const r = q("SELECT item_id, state, valid_to, days_json, substr(meta_json,1,200) m, last_evidence_at FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND item_id=?",T.team_id,T.user_id,T.agent_id,id);
  for (const x of r) console.log(x.item_id, "state="+x.state, "valid_to="+x.valid_to, "days="+x.days_json, "lea="+x.last_evidence_at);
}
console.log("\n=== J2. days_json empty distribution across persona ===");
console.log(q(`SELECT layer, count(*) total, sum(case when days_json IS NULL OR days_json='' OR days_json='[]' then 1 else 0 end) emptyDays FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY layer`,T.team_id,T.user_id,T.agent_id));
console.log("\n=== J3. all-agents empty days_json ===");
console.log(q(`SELECT agent_id, count(*) total, sum(case when days_json IS NULL OR days_json='' OR days_json='[]' then 1 else 0 end) emptyDays FROM soul_persona WHERE team_id=? AND user_id=? GROUP BY agent_id`,T.team_id,T.user_id));
db.close();
