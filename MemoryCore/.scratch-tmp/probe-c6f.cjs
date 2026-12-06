
const { DatabaseSync } = require("node:sqlite")
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true })
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"]
console.log("mood cols:", db.prepare("PRAGMA table_info(soul_mood_events)").all().map(c=>c.name).join(","))
const rows = db.prepare("SELECT * FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY rowid DESC LIMIT 6").all(...T)
for (const r of rows) console.log(JSON.stringify(r).slice(0, 340))
console.log("--- soul_events kinds last 20")
console.log(db.prepare("PRAGMA table_info(soul_events)").all().map(c=>c.name).join(","))
for (const r of db.prepare("SELECT * FROM soul_events WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY rowid DESC LIMIT 20").all(...T)) console.log(JSON.stringify(r).slice(0,260))
db.close()
