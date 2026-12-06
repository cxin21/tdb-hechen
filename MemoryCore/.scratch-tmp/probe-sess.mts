
import fs from "node:fs";
const { mineEpisodes } = await import("../src/core/soul/episode.ts");
const corpus = JSON.parse(fs.readFileSync("scripts/fixtures/soul-fulltest-corpus.json", "utf8"));
for (const key of ["ft-s02", "ft-s11-kept1"]) {
  const s = (corpus.sessions ?? []).find((x: any) => x.sessionKey === key);
  const rows = s.turns.map((t: any, i: number) => ({ team_id: "team-ft", user_id: "usr-ft", agent_id: "agt-ft-yanzhou",
    record_id: key + "-r" + i, session_id: key, role: t.role, message_text: t.text, recorded_at: t.at, timestamp: t.at }));
  const m = mineEpisodes(rows as any, { episodeWindowDays: 4000, verbatimMinChars: 8 } as any, { windowDays: 4000, maxMessages: 5000 } as any);
  console.log(key, m.episodes.map((e: any) => [e.kind, e.sessionId, e.at].join("|")).join(" ; "));
}
