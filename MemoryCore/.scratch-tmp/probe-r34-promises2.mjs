import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/r34-db2.db", { readOnly: true });
const s = (v, n) => (v === null || v === undefined ? v : String(v).slice(0, n));
console.log("episodes:", JSON.stringify(db.prepare("SELECT count(*) n, sum(CASE WHEN outcome_full<>'' THEN 1 ELSE 0 END) wf FROM soul_episodes").get()));
console.log("sessions:", JSON.stringify(db.prepare("SELECT DISTINCT session_id FROM soul_episodes").all().map((r) => r.session_id)));
const rows = db.prepare("SELECT episode_id, session_id, kind, user_stance, agent_stance, outcome, outcome_full, agent_stance_full FROM soul_episodes").all();
const s11 = rows.filter((r) => String(r.session_id ?? "").includes("s11"));
console.log("s11 count:", s11.length);
for (const r of s11) console.log(JSON.stringify({ k: r.kind, us: s(r.user_stance, 40), as: s(r.agent_stance, 30), o: s(r.outcome, 40), of: s(r.outcome_full, 90) }));
console.log("--- diff samples (outcome vs full) ---");
let n = 0;
for (const r of rows) { if (n >= 6) break; if (String(r.outcome) !== String(r.outcome_full)) { n += 1; console.log(JSON.stringify({ o: s(r.outcome, 50), of: s(r.outcome_full, 90) })); } }
