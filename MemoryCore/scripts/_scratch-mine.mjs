import { DatabaseSync } from "node:sqlite";
const { mineEpisodes } = await import("../src/core/soul/episode.ts");
const db = new DatabaseSync("D:/TDB/data/vectors.db", { readOnly: true });
const rows = db.prepare("SELECT record_id, session_id, session_key, role, message_text, recorded_at, timestamp FROM l0_conversations WHERE team_id='team-2k12lgb650' AND agent_id='agt-2m7buribzz' AND recorded_at >= '2026-11-20T00:00' ORDER BY recorded_at ASC").all();
console.log("ROWS", rows.length, "user", rows.filter(r=>r.role==="user").length);
const res = mineEpisodes(rows, { episodeWindowDays: 120, verbatimMinChars: 8 });
console.log("EPISODES", res.episodes.length, "quotes", (res.voiceQuotes??[]).length);
const byKind = {};
const bySess = {};
for (const e of res.episodes) { byKind[e.kind]=(byKind[e.kind]??0)+1; bySess[e.sessionId??"?"]=(bySess[e.sessionId??"?"]??0)+1; }
console.log("BY_KIND", JSON.stringify(byKind));
console.log("BY_SESS", JSON.stringify(bySess));
for (const e of res.episodes.slice(0,5)) console.log(JSON.stringify({id:e.episodeId, at:e.at, kind:e.kind, sess:e.sessionId, summary:String(e.summary??"").slice(0,80)}));
db.close();
