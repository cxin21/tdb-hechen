
const { DatabaseSync } = require("node:sqlite")
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true })
const T = { team: "team-2k12lgb650", user: "usr-2m7b1144d9", agent: "agt-2m7buribzz" }
const rows = db.prepare(`SELECT at, action, reason, evidence_json, before_json, after_hash FROM soul_ledger WHERE item_id = ? AND team_id=? AND user_id=? AND agent_id=? ORDER BY at`).all("identity:5d7d4ef07f09d0e6", T.team, T.user, T.agent)
console.log("entries:", rows.length)
for (const r of rows) {
  const ev = (() => { try { return JSON.parse(r.evidence_json) } catch { return null } })()
  let beforeEv = null
  if (r.before_json) { try { beforeEv = (JSON.parse(r.before_json) || {}).evidenceIds } catch {} }
  console.log(`${r.at} | ${r.action} | ${String(r.reason).slice(0,60)} | ev=${Array.isArray(ev) ? ev.length : "?"} | beforeEv=${Array.isArray(beforeEv) ? beforeEv.length : "null"}`)
}
// meta.lastDrift vs ledger drift rows for a sample of items
const persona = db.prepare(`SELECT item_id, layer, meta_json, updated_at FROM soul_persona WHERE team_id=? AND user_id=? AND agent_id=? AND meta_json LIKE '%lastDrift%'`).all(T.team, T.user, T.agent)
console.log("\nitems with lastDrift:", persona.length)
let matched = 0, mismatched = 0
const samples = []
for (const p of persona.slice(0, 60)) {
  const meta = JSON.parse(p.meta_json)
  const ld = meta.lastDrift
  const drift = db.prepare(`SELECT at FROM soul_ledger WHERE item_id=? AND layer='drift' AND team_id=? AND user_id=? AND agent_id=? ORDER BY at DESC LIMIT 1`).get(p.item_id, T.team, T.user, T.agent)
  const ok = drift && Math.abs(Date.parse(drift.at) - Date.parse(ld.at)) < 1000
  if (ok) matched++; else mismatched++
  if (!ok && samples.length < 5) samples.push({ item: p.item_id, ldAt: ld.at, lastLedgerAt: drift ? drift.at : null, verdict: ld.verdict })
}
console.log("matched:", matched, "mismatched:", mismatched)
console.log(JSON.stringify(samples, null, 1))
db.close()
