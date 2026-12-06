
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const rows = db.prepare("SELECT at, kind, label, delta_valence, note FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY at ASC").all(...T);
let prev = null;
const out = [];
for (const r of rows) {
  const t = Date.parse(r.at);
  const gap = prev ? (t - prev) / 3600000 : null;
  if (r.kind === "appraisal" && gap !== null && gap > 3) out.push({ at: r.at, gap: +gap.toFixed(2), label: r.label, dv: +(r.delta_valence ?? 0).toFixed(4), note: (r.note||"").slice(0,60) });
  prev = t;
}
console.log("total events:", rows.length, "appraisal after >3h gap:", out.length);
for (const o of out) console.log(JSON.stringify(o));
