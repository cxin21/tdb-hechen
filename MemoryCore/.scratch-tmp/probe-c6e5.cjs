
const { DatabaseSync } = require("node:sqlite")
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true })
const T = ["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"]
const snaps = db.prepare("SELECT ts, version, content_hash, payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? AND ts > '2026-11-19T00:00:00.000Z' ORDER BY ts").all(...T)
console.log("snapshots last 48h:", snaps.length)
const lines = []
let prevAnchor = null
for (const s of snaps) {
  let p = null
  try { p = JSON.parse(s.payload_json) } catch { continue }
  const anchor = p && p.anchor ? p.anchor.text : null
  if (anchor !== null && anchor !== prevAnchor) {
    lines.push({ ts: s.ts, v: s.version, anchor: anchor.replace(/\n+/g, " / ") })
    prevAnchor = anchor
  }
}
console.log("anchor changes:", lines.length)
for (const l of lines.slice(-14)) console.log("  " + l.ts + " v" + l.v + "  " + l.anchor)
const ev = db.prepare("SELECT recorded_at, kind, delta, cause_event_ids_json FROM soul_mood_events WHERE team_id=? AND user_id=? AND agent_id=? AND recorded_at > '2026-11-19T00:00:00.000Z' ORDER BY recorded_at").all(...T)
console.log("mood events 48h:", ev.length)
for (const e of ev.slice(-12)) console.log("  " + e.recorded_at + " " + e.kind + " d=" + Number(e.delta).toFixed(4) + " cause=" + String(e.cause_event_ids_json).slice(0,70))
db.close()
