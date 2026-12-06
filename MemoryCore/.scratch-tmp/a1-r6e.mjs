
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);

console.log("=== keeper relationship:hx-b5411c37ff in soul_persona? ===");
console.log(JSON.stringify(q(`SELECT item_id, layer, state, weight, merged_into, valid_to, valid_from, last_evidence_at, substr(text,1,50) t
  FROM soul_persona WHERE item_id LIKE '%b5411c37ff%'`), null, 1));

console.log("=== all relationship persona rows state/valid_to summary ===");
console.log(JSON.stringify(q(`SELECT state, count(*) c,
  sum(case when valid_to is null or trim(valid_to)='' then 1 else 0 end) live
  FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND layer='relationship' GROUP BY state`, T.team_id,T.user_id,T.agent_id)));

console.log("=== keeper id referenced by invalidate rows, count distinct === ");
console.log(JSON.stringify(q(`SELECT count(*) c, count(DISTINCT item_id) items FROM soul_ledger
  WHERE team_id=? AND user_id=? AND agent_id=? AND action='invalidate' AND reason LIKE '%b5411c37ff%'`, T.team_id,T.user_id,T.agent_id)));

console.log("=== does any persona row have item_id b5411 (any layer) === ");
console.log(JSON.stringify(q("SELECT count(*) c FROM soul_persona WHERE item_id LIKE ?", "%b5411c37ff%")));

console.log("=== relationship items that were admitted then invalidated today: do they exist now? ===");
const today = q(`SELECT item_id, action, at FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=?
  AND layer='relationship' AND at>='2026-11-20' ORDER BY at`, T.team_id,T.user_id,T.agent_id);
for (const r of today.slice(0,8)) {
  const p = q("SELECT item_id, state, valid_to, last_evidence_at FROM soul_persona WHERE item_id=?", r.item_id);
  console.log(r.at.slice(11,19), r.action, r.item_id, "persona=", JSON.stringify(p));
}
db.close();
