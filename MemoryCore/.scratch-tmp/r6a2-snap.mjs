import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T=["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const rows = db.prepare("SELECT ts,version,payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? AND ts BETWEEN ? AND ? ORDER BY ts").all(...T,"2026-11-19T20:00:00Z","2026-11-20T12:00:00Z");
for (const r of rows) {
  const txt = String(r.payload_json ?? "");
  const m = txt.match(/比基线[^。\\n]{0,30}/g) || [];
  const w = txt.match(/此刻[^。\\n]{0,40}/g) || [];
  console.log(r.ts, "v"+r.version, JSON.stringify([...new Set([...m,...w])].slice(0,4)));
}
db.close();
