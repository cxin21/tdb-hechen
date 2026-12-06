
const { DatabaseSync } = require("node:sqlite")
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true })
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" }
const persona = db.prepare(`SELECT item_id, meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND meta_json LIKE '%lastDrift%'`).all(T.team, T.user, T.agent)
const dist = {}
const mismatchDist = {}
for (const p of persona) {
  const ld = JSON.parse(p.meta_json).lastDrift
  dist[ld.verdict] = (dist[ld.verdict]||0)+1
  const row = db.prepare(`SELECT at FROM soul_ledger WHERE item_id=? AND action='drift' AND team_id=? AND user_id=? AND agent_id=? ORDER BY at DESC LIMIT 1`).get(p.item_id, T.team, T.user, T.agent)
  const ok = row && Math.abs(Date.parse(row.at) - Date.parse(ld.at)) < 1000
  if (!ok) mismatchDist[ld.verdict] = (mismatchDist[ld.verdict]||0)+1
}
console.log("all:", JSON.stringify(dist))
console.log("mismatch:", JSON.stringify(mismatchDist))
db.close()
