import fs from "node:fs";
import { mineEpisodes, episodeRepaired } from "../src/core/soul/episode.js";
import { extractAffectReferent } from "../src/core/soul/emotion.js";

const corpus = JSON.parse(fs.readFileSync("scripts/fixtures/soul-fulltest-corpus.json", "utf8"));
const wanted = ["ft-s11-kept1", "ft-s11-kept2", "ft-s11-broken"];
const all: any[] = corpus.sessions ?? corpus;
const sessions = all.filter((s: any) => wanted.includes(s.sessionKey));
console.log("sessions:", sessions.map((s: any) => s.sessionKey).join(","));

const rows: any[] = [];
for (const s of sessions) {
  let i = 0;
  for (const t of s.turns) {
    i += 1;
    rows.push({
      record_id: s.sessionKey + "-" + String(i).padStart(2, "0"),
      session_id: s.sessionKey,
      team_id: "team-ft",
      user_id: "usr-ft",
      agent_id: "agt-ft-yanzhou",
      role: t.role,
      message_text: t.text,
      recorded_at: t.at,
    });
  }
}

const res = mineEpisodes(rows as any, { personName: "何晨", episodeWindowDays: 4000, maxEpisodeMessages: 5000 } as any, { windowDays: 4000, maxMessages: 5000 } as any);
console.log("mined:", res.episodes.length, "stats:", JSON.stringify(res.stats));
for (const ep of res.episodes) {
  const ref = extractAffectReferent(ep.userStance) || extractAffectReferent(ep.object) || "(empty)";
  console.log([ep.at, ep.sessionId, ep.kind, "ref=" + JSON.stringify(ref), "rep=" + episodeRepaired(ep), "u=" + JSON.stringify((ep.userStance ?? "").slice(0, 30)), "out=" + JSON.stringify((ep.outcome ?? "").slice(0, 20)), "outFull=" + JSON.stringify((ep.outcomeFull ?? "").slice(0, 46))].join(" | "));
}
