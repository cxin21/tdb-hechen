import { DatabaseSync } from "node:sqlite";
const { mineEpisodes, isUtteranceLike } = await import("../src/core/soul/episode.ts");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
for (const day of ["2026-11-22","2026-11-21","2026-11-20"]) {
  const rows = db.prepare("SELECT record_id, session_id, session_key, role, message_text, recorded_at, timestamp FROM l0_conversations WHERE team_id='team-2k12lgb650' AND agent_id='agt-2m7buribzz' AND recorded_at >= ? AND recorded_at < ? ORDER BY recorded_at ASC").all(day+"T00:00", day+"T23:59:59");
  const users = rows.filter(r=>r.role==="user");
  let utt=0;
  for (const r of users) { const t=String(r.message_text||"").replace(/\s+/gu," ").trim(); if (t.length>=8 && isUtteranceLike(t)) utt++; }
  const res = mineEpisodes(rows, { episodeWindowDays: 120, verbatimMinChars: 8 });
  console.log(day, "rows", rows.length, "user", users.length, "utteranceLike", utt, "=> episodes", res.episodes.length, "quotes", (res.voiceQuotes??[]).length);
}
const sample = db.prepare("SELECT message_text FROM l0_conversations WHERE team_id='team-2k12lgb650' AND agent_id='agt-2m7buribzz' AND role='user' AND recorded_at >= '2026-11-22T00:00' ORDER BY recorded_at DESC LIMIT 4").all();
for (const s of sample) { const t=String(s.message_text).replace(/\s+/gu," ").trim(); console.log("USER utt="+isUtteranceLike(t)+" :: "+t.slice(0,80)); }
db.close();
