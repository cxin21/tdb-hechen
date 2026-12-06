import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/r34-db2.db", { readOnly: true });
const cols = db.prepare("PRAGMA table_info(soul_promises)").all().map((r) => r.name);
console.log("promise cols:", cols.join(","));
console.log("promises:", JSON.stringify(db.prepare("SELECT * FROM soul_promises").all(), null, 1).slice(0, 2500));
console.log("episodes:", JSON.stringify(db.prepare("SELECT count(*) n, sum(CASE WHEN outcome_full<>'' THEN 1 ELSE 0 END) wf FROM soul_episodes").get()));
console.log("s11 eps:", JSON.stringify(db.prepare("SELECT episode_id, session_id, kind, left(user_stance,30) us, left(agent_stance,20) as_, left(outcome,20) o, left(outcome_full,60) of FROM soul_episodes WHERE session_id LIKE '%s11%'").all(), null, 1).slice(0, 3000));
console.log("sessions:", JSON.stringify(db.prepare("SELECT DISTINCT session_id FROM soul_episodes ORDER BY session_id").all().map((r) => r.session_id)));
