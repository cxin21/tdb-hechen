import { DatabaseSync } from "node:sqlite";
import { factsFromEpisode } from "../src/core/soul/history.js";
import { episodeRepaired } from "../src/core/soul/episode.js";
import { extractAffectReferent } from "../src/core/soul/emotion.js";

const db = new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/r34-db2.db", { readOnly: true });
const eps = db.prepare("SELECT * FROM soul_episodes ORDER BY at").all().map((r) => ({
  episodeId: r.episode_id, at: r.at, day: r.day, kind: r.kind, title: r.title, object: r.object,
  participants: JSON.parse(r.participants_json ?? "[]"), userStance: r.user_stance,
  agentStance: r.agent_stance, cost: r.cost, outcome: r.outcome, outcomeFull: r.outcome_full,
  agentStanceFull: r.agent_stance_full, valence: r.valence, arousal: r.arousal, intensity: r.intensity,
  evidenceIds: JSON.parse(r.evidence_json ?? "[]"), sessionId: r.session_id, quote: JSON.parse(r.quote_json ?? "{}"),
  affectSource: r.affect_source, signals: JSON.parse(r.signals_json ?? "[]"),
}));
const byId = new Map(eps.map((e) => [e.episodeId, e]));
const promises = eps.flatMap(factsFromEpisode).filter((f) => f.kind === "promise");
for (const p of promises) {
  const pe = byId.get(p.episodeIds[0]);
  const sameSession = eps.filter((e) => e.at > p.at && e.sessionId === pe?.sessionId);
  console.log("\n== promise", p.at, "session=", pe?.sessionId, "object=", JSON.stringify(String(p.object).slice(0, 24)));
  console.log("   text:", String(p.text).slice(0, 50));
  for (const e of sameSession) {
    console.log("   same-session later:", e.at, "kind=", e.kind, "repaired=", episodeRepaired(e),
      "| out=", String(e.outcome).slice(0, 20), "| outFull=", String(e.outcomeFull ?? "").slice(0, 70));
  }
  if (sameSession.length === 0) console.log("   (no later episode in same session)");
}
