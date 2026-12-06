
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);

console.log("=== churn item rows on 11-18 ===");
const rows = q(`SELECT at, action, before_hash, after_hash, evidence_json, substr(reason,1,70) rs
  FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id='relationship:hx-fccffbc40095'
  AND at LIKE '2026-11-18T00%' ORDER BY at LIMIT 8`, T.team_id,T.user_id,T.agent_id);
for (const r of rows) console.log(r.at.slice(11,23), r.action, String(r.before_hash).slice(0,10), "->", String(r.after_hash).slice(0,10), "|", r.rs);

console.log("\n=== how many admit rows have null before_hash for that item (whole history) ===");
console.log(JSON.stringify(q(`SELECT action, count(*) c, sum(case when before_hash is null then 1 else 0 end) nullBefore,
  sum(case when before_hash=after_hash then 1 else 0 end) noop
  FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND item_id='relationship:hx-fccffbc40095'
  GROUP BY action`, T.team_id,T.user_id,T.agent_id)));

console.log("\n=== persona rows for those churned items (state/merged_into) ===");
console.log(JSON.stringify(q(`SELECT item_id, state, weight, substr(text,1,40) t, merged_into, valid_to, last_evidence_at
  FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND item_id IN
  ('relationship:hx-fccffbc40095','relationship:hx-b5411c37ff','relationship:hx-98b92236ff97')`, T.team_id,T.user_id,T.agent_id), null, 1));

console.log("\n=== declared frozen rows: merged_into null? ===");
console.log(JSON.stringify(q(`SELECT layer, state, count(*) c, sum(case when merged_into is null then 1 else 0 end) mergedNull
  FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND valid_to IS NOT NULL AND trim(valid_to)<>''
  GROUP BY layer, state`, T.team_id,T.user_id,T.agent_id)));
db.close();
