
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
console.log("--- soul_emotions columns ---");
console.log(db.prepare("PRAGMA table_info(soul_emotions)").all().map(c => c.name + ":" + c.type).join(", "));
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const cols = db.prepare("PRAGMA table_info(soul_emotions)").all().map(c=>c.name);
const atCol = cols.includes("at") ? "at" : (cols.includes("created_at")?"created_at":"occurred_at");
const rows = db.prepare("SELECT * FROM soul_emotions WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY " + atCol + " ASC").all(...T);
console.log("rows:", rows.length);
for (const r of rows) console.log(r[atCol], "|", r.label, "| v=", r.valence, "| a=", r.arousal, "| i=", r.intensity, "| hl=", r.half_life_hours, "| obj=", String(r.object||"").slice(0,18));
