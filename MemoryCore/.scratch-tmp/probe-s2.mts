
import fs from "node:fs";
const { mineEpisodes } = await import("../src/core/soul/episode.ts");
const { factsFromEpisode } = await import("../src/core/soul/history.ts");
const corpus = JSON.parse(fs.readFileSync("scripts/fixtures/soul-fulltest-corpus.json", "utf8"));
const sessions = corpus.sessions ?? [];
for (const name of ["ft-s02", "ft-s07", "ft-s05"]) {
  const s = sessions.find((x: any) => x.sessionKey === name);
  if (!s) { console.log("MISSING", name); continue; }
  const rows = s.turns.map((t: any, i: number) => ({ team_id: "team-ft", user_id: "usr-ft", agent_id: "agt-ft-yanzhou",
    record_id: name + "-r" + i, session_id: name, role: t.role, message_text: t.text, recorded_at: t.at, timestamp: t.at }));
  const m = mineEpisodes(rows as any, { episodeWindowDays: 4000, verbatimMinChars: 8 } as any, { windowDays: 4000, maxMessages: 5000 } as any);
  console.log("=== " + name, "eps", m.episodes.length);
  for (const ep of m.episodes) {
    const facts = factsFromEpisode(ep as any);
    console.log(" ep", ep.kind, ep.at, "val", ep.valence?.toFixed?.(2), "rep", /(?:补上了|已按|已对齐|已改|改完|改口)/u.test(ep.outcomeFull ?? ep.outcome ?? ""));
    for (const f of facts) console.log("    ", f.kind, "|", String(f.text).slice(0, 80));
  }
}
