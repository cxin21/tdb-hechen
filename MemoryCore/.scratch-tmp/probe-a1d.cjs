
const { DatabaseSync } = require("node:sqlite")
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true })
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" }
const persona = db.prepare(`SELECT item_id, layer, state, meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND meta_json LIKE '%lastDrift%'`).all(T.team, T.user, T.agent)
const byLayer = {}
const examples = []
for (const p of persona) {
  const ld = JSON.parse(p.meta_json).lastDrift
  if (ld.verdict !== "freeze") continue
  const row = db.prepare(`SELECT at, gates_json, reason FROM soul_ledger WHERE item_id=? AND action='drift' AND team_id=? AND user_id=? AND agent_id=? ORDER BY at DESC LIMIT 1`).get(p.item_id, T.team, T.user, T.agent)
  const ok = row && Math.abs(Date.parse(row.at) - Date.parse(ld.at)) < 1000
  if (ok) continue
  byLayer[p.layer] = (byLayer[p.layer]||0)+1
  if (examples.length < 6) examples.push({ item: p.item_id, layer: p.layer, state: p.state, ldAt: ld.at, ledgerAt: row?row.at:null, gates: row?row.gates_json:null })
}
console.log("freeze-mismatch by layer:", JSON.stringify(byLayer))
console.log(JSON.stringify(examples, null, 1))
db.close()
