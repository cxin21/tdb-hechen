
import fs from "node:fs";
const { mineEpisodes } = await import("../src/core/soul/episode.ts");
const { factsFromEpisode, attachRepairs } = await import("../src/core/soul/history.ts");
const corpus = JSON.parse(fs.readFileSync("scripts/fixtures/soul-fulltest-corpus.json", "utf8"));
for (const key of ["ft-s02", "ft-s07", "ft-s06c"]) {
  const s = (corpus.sessions ?? []).find((x: any) => x.sessionKey === key);
  if (!s) { console.log("MISSING", key); continue; }
  const rows = s.turns.map((t: any, i: number) => ({ team_id: "team-ft", user_id: "usr-ft", agent_id: "agt-ft-yanzhou",
    record_id: key + "-r" + i, session_id: key, role: t.role, message_text: t.text, recorded_at: t.at, timestamp: t.at }));
  const m = mineEpisodes(rows as any, { episodeWindowDays: 4000, verbatimMinChars: 8 } as any, { windowDays: 4000, maxMessages: 5000 } as any);
  const facts = m.episodes.flatMap((e: any) => factsFromEpisode(e));
  const after = attachRepairs(facts, m.episodes as any);
  console.log("=== " + key, "eps", m.episodes.length, "facts", facts.length, "->", after.length);
  for (const f of facts) console.log("  before", f.kind, "|", f.text.slice(0, 70));
  for (const f of after) console.log("  after ", f.kind, "|", f.text.slice(0, 70));
}
