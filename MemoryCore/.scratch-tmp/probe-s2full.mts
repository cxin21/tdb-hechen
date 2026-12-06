
import fs from "node:fs";
const { mineEpisodes } = await import("../src/core/soul/episode.ts");
const corpus = JSON.parse(fs.readFileSync("scripts/fixtures/soul-fulltest-corpus.json", "utf8"));
const s = (corpus.sessions ?? []).find((x: any) => x.sessionKey === "ft-s02");
const rows = s.turns.map((t: any, i: number) => ({ team_id: "team-ft", user_id: "usr-ft", agent_id: "agt-ft-yanzhou",
  record_id: "ft-s02-r" + i, session_id: "ft-s02", role: t.role, message_text: t.text, recorded_at: t.at, timestamp: t.at }));
const m = mineEpisodes(rows as any, { episodeWindowDays: 4000, verbatimMinChars: 8 } as any, { windowDays: 4000, maxMessages: 5000 } as any);
for (const ep of m.episodes) {
  console.log("----", ep.kind, ep.at, "val", ep.valence, "id", ep.episodeId);
  console.log("  userStance:", JSON.stringify(ep.userStance));
  console.log("  agentStance:", JSON.stringify(ep.agentStance));
  console.log("  outcome:", JSON.stringify(ep.outcome));
  console.log("  outcomeFull:", JSON.stringify(ep.outcomeFull));
  console.log("  object:", JSON.stringify(ep.object), "participants:", JSON.stringify(ep.participants));
}
