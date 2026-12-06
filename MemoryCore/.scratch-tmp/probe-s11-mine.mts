import fs from "node:fs";
import { mineEpisodes } from "../src/core/soul/episode.js";
const fix = JSON.parse(fs.readFileSync("D:/TDB/td-agemem/MemoryCore/scripts/fixtures/soul-fulltest-corpus.json", "utf8"));
const s11 = fix.sessions.filter((s) => String(s.sessionKey ?? "").startsWith("ft-s11"));
const rows = [];
for (const s of s11) for (const t of s.turns) rows.push({
  record_id: s.sessionKey + "-" + t.at, session_id: s.sessionKey, role: t.role,
  message_text: t.text, timestamp: t.at, recorded_at: t.at, team_id: "team-ft", user_id: "usr-ft", agent_id: "agt-ft",
});
const res = mineEpisodes(rows, { episodeWindowDays: 4000, verbatimMinChars: 8 }, { windowDays: 4000, maxMessages: 5000 });
console.log("mined:", res.episodes.length);
for (const ep of res.episodes) console.log(JSON.stringify({ s: ep.sessionId, at: ep.at.slice(11,19), kind: ep.kind, us: String(ep.userStance).slice(0,24), as: String(ep.agentStance).slice(0,20), o: String(ep.outcome).slice(0,16), of: String(ep.outcomeFull ?? "").slice(0,50) }));
