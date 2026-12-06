
const { DatabaseSync } = require("node:sqlite")
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true })
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" }
for (const id of ["human:pp-0a9ee8daa417","identity:5d7d4ef07f09d0e6"]) {
  const rows = db.prepare(`SELECT at, action, gates_json, reason FROM soul_ledger WHERE item_id=? AND team_id=? AND user_id=? AND agent_id=? ORDER BY at`).all(id, T.team, T.user, T.agent)
  console.log("=== " + id + " (" + rows.length + " rows)")
  for (const r of rows) console.log("  " + r.at + " | " + r.action + " | " + String(r.gates_json).slice(0,40) + " | " + String(r.reason).slice(0,50))
  const st = db.prepare("SELECT state, weight, valid_to, updated_at, last_evidence_at FROM soul_persona WHERE item_id=? AND team_id=? AND user_id=? AND agent_id=?").get(id, T.team, T.user, T.agent)
  console.log("  current:", JSON.stringify(st))
}
db.close()
