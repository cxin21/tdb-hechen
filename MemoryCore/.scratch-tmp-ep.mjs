import { DatabaseSync } from "node:sqlite";
import { mineEpisodes } from "./src/core/soul/episode.js";
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const sel = "SELECT record_id, session_id, role, message_text, recorded_at, user_id, agent_id FROM l0_conversations WHERE agent_id=? AND recorded_at >= ? AND recorded_at < ? ORDER BY recorded_at ASC";
const cfg = { episodeWindowDays: 30, verbatimMinChars: 8 };
for (const [label, from, to] of [["11-21","2026-11-21T00:00:00Z","2026-11-22T00:00:00Z"],["11-22","2026-11-22T00:00:00Z","2026-11-23T00:00:00Z"]]) {
  const rows = db.prepare(sel).all("agt-2m7buribzz", from, to);
  const userRows = rows.filter(r=>r.role==="user");
  const res = mineEpisodes(rows, cfg, { windowDays: 30 });
  console.log(label, "L0", rows.length, "user", userRows.length, "-> mined", res.episodes.length);
  for (const e of res.episodes.slice(0,5)) console.log("   ", e.kind, e.at, JSON.stringify(String(e.title||"").slice(0,45)));
}
db.close();