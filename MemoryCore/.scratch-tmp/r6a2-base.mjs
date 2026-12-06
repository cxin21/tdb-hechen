import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const T=["team-2k12lgb650","usr-2m7b1144d9","agt-2m7buribzz"];
const rows = db.prepare("SELECT ts,version,payload_json FROM soul_snapshots WHERE team_id=? AND user_id=? AND agent_id=? ORDER BY ts DESC LIMIT 3").all(...T);
for (const r of rows) {
  const s = String(r.payload_json ?? "");
  console.log(r.ts, "len="+s.length, "baselineValence" in {} ? "" : (s.includes("baselineValence") ? "HAS baselineValence" : "no baselineValence"));
  const m = s.match(/"baseline[^,]{0,60}/g);
  if (m) console.log("  ", JSON.stringify(m.slice(0,6)));
}
db.close();
