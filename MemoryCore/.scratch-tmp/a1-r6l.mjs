
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);
console.log("=== K1. no-op rows (before_hash=after_hash) by day, action, prod agent ===");
for (const r of q(`SELECT substr(at,1,10) d, action, layer, count(*) c FROM soul_ledger
  WHERE team_id=? AND user_id=? AND agent_id=? AND before_hash IS NOT NULL AND before_hash=after_hash
  GROUP BY d, action, layer ORDER BY d`,T.team_id,T.user_id,T.agent_id)) console.log(r.d, r.action, r.layer, "c="+r.c);
console.log("\n=== K2. same across ALL agents (is no-op systemic?) ===");
for (const r of q(`SELECT agent_id, substr(at,1,10) d, action, count(*) c FROM soul_ledger
  WHERE team_id=? AND user_id=? AND before_hash IS NOT NULL AND before_hash=after_hash
  GROUP BY agent_id, d, action ORDER BY d DESC LIMIT 25`,T.team_id,T.user_id)) console.log(r.agent_id, r.d, r.action, "c="+r.c);
console.log("\n=== K3. drift rows after 2026-11-19T21:32 (worker.ts fix mtime) ===");
for (const r of q("SELECT at, layer, item_id, substr(before_hash,1,8) bh, substr(after_hash,1,8) ah, substr(reason,1,60) rs FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? AND action='drift' AND at>? ORDER BY at",T.team_id,T.user_id,T.agent_id,"2026-11-19T21:32:00Z")) console.log(r.at, r.layer, r.item_id, r.bh+"->"+r.ah, "|", r.rs);
console.log("\n=== K4. identity no-op update rows: evidence distinctness per item (is each row new evidence?) ===");
for (const r of q(`SELECT item_id, count(*) n, count(distinct evidence_json) dev, min(at) f, max(at) l FROM soul_ledger
  WHERE team_id=? AND user_id=? AND agent_id=? AND layer='identity' AND action='update' AND before_hash=after_hash
  GROUP BY item_id ORDER BY n DESC LIMIT 5`,T.team_id,T.user_id,T.agent_id)) console.log(r.item_id, "n="+r.n, "dev="+r.dev, r.f.slice(5,19), "->", r.l.slice(5,19));
db.close();
