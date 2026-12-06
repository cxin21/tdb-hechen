
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const q = (sql) => db.prepare(sql).all();
console.log("=== soul_mood_state ===");
for (const r of q("SELECT team_id,user_id,agent_id,label,valence,arousal,intensity,half_life_hours,updated_at FROM soul_mood_state")) {
  console.log([r.team_id,r.user_id,r.agent_id,r.label,Number(r.valence).toFixed(6),Number(r.arousal).toFixed(4),Number(r.intensity).toFixed(4),r.half_life_hours,r.updated_at].join(" | "));
}
console.log("=== soul_state ===");
for (const r of q("SELECT team_id,user_id,agent_id,valence,arousal,baseline_valence,baseline_arousal,sample_count,emotion_label,updated_at FROM soul_state")) {
  console.log([r.team_id,r.user_id,r.agent_id,Number(r.valence).toFixed(6),Number(r.baseline_valence).toFixed(6),Number(r.baseline_arousal).toFixed(4),r.sample_count,r.emotion_label,r.updated_at].join(" | "));
}
console.log("=== soul_ledger mood_bias (last 12) ===");
for (const r of q("SELECT at, reason, entry_id FROM soul_ledger WHERE gates_json LIKE '%mood_bias%' ORDER BY at DESC LIMIT 12")) {
  console.log(r.at + " | " + r.entry_id + " | " + String(r.reason).replace(/\n/g, " "));
}
console.log("=== count mood_bias ===");
console.log(JSON.stringify(q("SELECT COUNT(*) c FROM soul_ledger WHERE gates_json LIKE '%mood_bias%'")));
console.log("=== soul_mood_events last 6 ===");
for (const r of q("SELECT at,kind,label,delta_valence,note FROM soul_mood_events ORDER BY at DESC LIMIT 6")) console.log([r.at,r.kind,r.label,r.delta_valence,String(r.note).slice(0,80)].join(" | "));
db.close();
