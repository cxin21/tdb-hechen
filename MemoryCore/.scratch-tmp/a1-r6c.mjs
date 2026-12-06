
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);

console.log("=== persona columns ===");
console.log(q("PRAGMA table_info(soul_persona)").map(c=>c.name+":"+c.type).join(", "));

console.log("\n=== A5 identity repeat rows: is evidence identical? ===");
const rep = q(`SELECT at, item_id, substr(before_hash,1,8) bh, substr(after_hash,1,8) ah,
  length(evidence_json) elen, evidence_json, reason FROM soul_ledger
  WHERE team_id=? AND user_id=? AND agent_id=? AND layer='identity' AND action='update'
  AND at>='2026-11-20T05' AND at<'2026-11-20T09' ORDER BY at LIMIT 6`, T.team_id,T.user_id,T.agent_id);
for (const r of rep) console.log(r.at.slice(11,19), r.bh+"->"+r.ah, "elen="+r.elen, "|", r.reason, "|", JSON.stringify(r.evidence_json).slice(0,150));

// count rows where before_hash == after_hash today per layer
console.log("\n=== A6 no-op update/drift rows today (before_hash==after_hash) ===");
const noop = q(`SELECT layer, action, count(*) c FROM soul_ledger
  WHERE team_id=? AND user_id=? AND agent_id=? AND at>='2026-11-20' AND before_hash IS NOT NULL AND before_hash=after_hash
  GROUP BY layer, action ORDER BY c DESC`, T.team_id,T.user_id,T.agent_id);
console.log(noop.map(r=>`${r.layer}/${r.action} c=${r.c}`).join("\n") || "(none)");

// same but whole history, focus on identity
console.log("\n=== A7 no-op rows whole history (top) ===");
const noop2 = q(`SELECT layer, action, count(*) c FROM soul_ledger
  WHERE team_id=? AND user_id=? AND agent_id=? AND before_hash IS NOT NULL AND before_hash=after_hash
  GROUP BY layer, action ORDER BY c DESC LIMIT 10`, T.team_id,T.user_id,T.agent_id);
console.log(noop2.map(r=>`${r.layer}/${r.action} c=${r.c}`).join("\n") || "(none)");

console.log("\n=== D2 expired declared-layer rows ===");
const cols = q("PRAGMA table_info(soul_persona)").map(c=>c.name);
const sel = ["layer","state","weight","substr(text,1,40) t","valid_from","valid_to","confidence","epistemic","drift_json"];
if (cols.includes("superseded")) sel.push("superseded");
for (const c of cols) if (/supersed/i.test(c)) sel.push(c);
const rows = q(`SELECT ${sel.join(", ")} FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=?
  AND valid_to IS NOT NULL AND trim(valid_to)<>'' AND layer IN ('boundary','values','narrative')
  ORDER BY layer, valid_to`, T.team_id,T.user_id,T.agent_id);
for (const r of rows) console.log(JSON.stringify(r));
db.close();
