
import fs from "node:fs";
import path from "node:path";
const { mineEpisodes } = await import("../src/core/soul/episode.ts");
const { factsFromEpisode } = await import("../src/core/soul/history.ts");

const corpusPath = path.join(process.cwd(), "scripts/fixtures/soul-fulltest-corpus.json");
const corpus = JSON.parse(fs.readFileSync(corpusPath, "utf8"));
const sessions = corpus.sessions ?? corpus.fixture?.sessions ?? [];
const want = ["ft-s11-kept1", "ft-s06c", "ft-s09a"];
for (const name of want) {
  const s = sessions.find((x: any) => x.sessionKey === name);
  if (!s) { console.log("MISSING", name); continue; }
  const rows = s.turns.map((t: any, i: number) => ({
    record_id: name + "-r" + i,
    team_id: "team-ft", user_id: "usr-ft", agent_id: "agt-ft-yanzhou",
    session_id: name, role: t.role, message_text: t.text,
    recorded_at: t.at, timestamp: t.at,
  }));
  const mined = mineEpisodes(rows as any, { episodeWindowDays: 4000, verbatimMinChars: 8 } as any, { windowDays: 4000, maxMessages: 5000 } as any);
  const eps = mined.episodes;
  console.log("=== " + name + " episodes=" + eps.length);
  for (const ep of eps) {
    const facts = factsFromEpisode(ep as any);
    console.log(" ep", ep.kind, "at", ep.at, "val", ep.valence?.toFixed?.(2), "addr", (ep.signals ?? []).filter((x: string) => x.startsWith("slot:")).join(","),
      "rep", /(?:补上了|已按|已对齐|已改|改完|改口)/u.test(ep.outcomeFull ?? ep.outcome ?? ""));
    for (const f of facts) console.log("    fact", f.kind, "|", f.layer, "|", String(f.text).slice(0, 70));
  }
}
