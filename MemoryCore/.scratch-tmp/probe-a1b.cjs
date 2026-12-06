
const { DatabaseSync } = require("node:sqlite")
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true })
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" }
const persona = db.prepare(`SELECT item_id, layer, meta_json FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND meta_json LIKE '%lastDrift%'`).all(T.team, T.user, T.agent)
let matched = 0, mismatched = 0, noLedger = 0
const samples = []
for (const p of persona) {
  const ld = JSON.parse(p.meta_json).lastDrift
  const row = db.prepare(`SELECT at, reason FROM soul_ledger WHERE item_id=? AND action='drift' AND team_id=? AND user_id=? AND agent_id=? ORDER BY at DESC LIMIT 1`).get(p.item_id, T.team, T.user, T.agent)
  if (!row) { noLedger++; if (samples.length < 3) samples.push({ item: p.item_id, ldAt: ld.at, ledger: null }); continue }
  const ok = Math.abs(Date.parse(row.at) - Date.parse(ld.at)) < 1000
  if (ok) matched++; else { mismatched++; if (samples.length < 5) samples.push({ item: p.item_id, ldAt: ld.at, ledgerAt: row.at, verdict: ld.verdict }) }
}
console.log("items:", persona.length, "matched:", matched, "mismatched:", mismatched, "noDriftLedger:", noLedger)
console.log(JSON.stringify(samples, null, 1))
const tot = db.prepare("SELECT action, COUNT(*) c FROM soul_ledger WHERE team_id=? AND user_id=? AND agent_id=? GROUP BY action").all(T.team, T.user, T.agent)
console.log(JSON.stringify(tot))
db.close()
