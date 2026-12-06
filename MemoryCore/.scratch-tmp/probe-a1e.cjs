
const { DatabaseSync } = require("node:sqlite")
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true })
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" }
const rows = db.prepare(`SELECT at, action, before_json, evidence_json, after_hash FROM soul_ledger WHERE item_id=? AND team_id=? AND user_id=? AND agent_id=? AND at='2026-11-19T05:51:54.493Z'`).all("identity:5d7d4ef07f09d0e6", T.team, T.user, T.agent)
for (const r of rows) {
  const before = r.before_json ? JSON.parse(r.before_json) : null
  const ev = JSON.parse(r.evidence_json || "[]")
  console.log(r.action, "| before.evidenceIds:", before ? JSON.stringify(before.evidenceIds) : null)
  console.log("   after.evidenceIds:", JSON.stringify(ev), "| afterHash:", String(r.after_hash).slice(0,12))
  if (before) console.log("   added:", JSON.stringify(ev.filter(x => !before.evidenceIds.includes(x))))
  if (before) console.log("   before.text:", String(before.text).slice(0,80))
}
db.close()
