
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = { team_id: "team-2k12lgb650", user_id: "usr-2m7b1144d9", agent_id: "agt-2m7buribzz" };
const q = (sql, ...p) => db.prepare(sql).all(...p);

console.log("=== gate_stats: first/last per code (prod) ===");
const gs = q(`SELECT code, count(*) c, min(at) f, max(at) l FROM soul_gate_stats
  WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY code ORDER BY l DESC`, T.team_id,T.user_id,T.agent_id);
for (const r of gs) console.log(`${r.code.padEnd(28)} c=${String(r.c).padStart(5)} ${r.f} .. ${r.l}`);

console.log("\n=== gate_stats raw columns ===");
console.log(q("PRAGMA table_info(soul_gate_stats)").map(c=>c.name).join(", "));

console.log("\n=== stance_missing last 12 rows with layer ===");
const sm = q(`SELECT at, layer, code, detail FROM soul_gate_stats WHERE team_id=? AND user_id=? AND agent_id=? AND code='stance_missing' ORDER BY at DESC LIMIT 12`, T.team_id,T.user_id,T.agent_id);
for (const r of sm) console.log(r.at, r.layer||"", String(r.detail||"").slice(0,80));

console.log("\n=== prefilter_* first 8 rows ===");
const pf = q(`SELECT at, layer, code FROM soul_gate_stats WHERE team_id=? AND user_id=? AND agent_id=? AND code LIKE 'prefilter%' ORDER BY at ASC LIMIT 8`, T.team_id,T.user_id,T.agent_id);
for (const r of pf) console.log(r.at, r.layer, r.code);

console.log("\n=== churn boundary: relationship rows per hour 11-18T20..11-19T06 ===");
const hr = q(`SELECT substr(at,1,13) h, action, count(*) c FROM soul_ledger
  WHERE team_id=? AND user_id=? AND agent_id=? AND layer='relationship' AND at>='2026-11-18T20' AND at<'2026-11-19T08'
  GROUP BY h, action ORDER BY h`, T.team_id,T.user_id,T.agent_id);
for (const r of hr) console.log(r.h, r.action, r.c);
db.close();
