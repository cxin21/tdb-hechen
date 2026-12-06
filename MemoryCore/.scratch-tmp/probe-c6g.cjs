
const { DatabaseSync } = require("node:sqlite")
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true })
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"]
console.log("episode cols:", db.prepare("PRAGMA table_info(soul_episodes)").all().map(c=>c.name).join(","))
const snaps = db.prepare("SELECT ts, version, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? AND ts > '2026-11-19T12:00:00.000Z' ORDER BY ts").all(...T)
const appr = db.prepare("SELECT at, kind, label, delta_valence, cause_event_ids_json FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? AND kind='appraisal' AND at > '2026-11-19T12:00:00.000Z' ORDER BY at").all(...T)
console.log("appraisals:", appr.length)
let prev = null
for (const s of snaps) {
  let p = null; try { p = JSON.parse(s.payload_json) } catch { continue }
  const anchor = p && p.anchor ? p.anchor.text : null
  if (anchor !== null && anchor !== prev) {
    const before = appr.filter(a => a.at <= s.ts).slice(-3)
    console.log("\nCHANGE " + s.ts + " v" + s.version + "  " + anchor.replace(/\n+/g," / "))
    for (const a of before) console.log("   prior appraisal " + a.at + " " + a.label + " dv=" + Number(a.delta_valence).toFixed(3) + " cause=" + String(a.cause_event_ids_json))
    prev = anchor
  }
}
db.close()
