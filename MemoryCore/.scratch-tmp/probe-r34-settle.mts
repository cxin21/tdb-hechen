import { DatabaseSync } from "node:sqlite";
import { factsFromEpisode, settlePromises } from "../src/core/soul/history.js";
import { episodeRepaired } from "../src/core/soul/episode.js";
import { extractAffectReferent } from "../src/core/soul/emotion.js";

const db = new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/r34-db2.db", { readOnly: true });
const rows = db.prepare("SELECT * FROM soul_episodes ORDER BY at").all();
const eps = rows.map((r) => ({
  episodeId: r.episode_id, at: r.at, day: r.day, kind: r.kind, title: r.title, object: r.object,
  participants: JSON.parse(r.participants_json ?? "[]"),
  userStance: r.user_stance, agentStance: r.agent_stance, cost: r.cost,
  outcome: r.outcome, outcomeFull: r.outcome_full, agentStanceFull: r.agent_stance_full,
  valence: r.valence, arousal: r.arousal, intensity: r.intensity,
  evidenceIds: JSON.parse(r.evidence_json ?? "[]"), sessionId: r.session_id,
  quote: JSON.parse(r.quote_json ?? "{}"), affectSource: r.affect_source,
  signals: JSON.parse(r.signals_json ?? "[]"), layers: undefined, persons: undefined,
}));
const facts = eps.flatMap(factsFromEpisode);
const promises = facts.filter((f) => f.kind === "promise");
console.log("promise facts:", JSON.stringify(promises.map((p) => ({ at: p.at, object: p.object, text: String(p.text).slice(0, 40), ids: p.episodeIds })), null, 1));
const settled = settlePromises(facts, eps).filter((f) => f.kind === "promise");
console.log("settled:", JSON.stringify(settled.map((p) => ({ object: p.object, at: p.at, fulfillment: p.fulfillment, ids: p.episodeIds })), null, 1));
// 逐承诺打印 later 与判据
for (const p of promises) {
  const later = eps.filter((ep) => ep.at > p.at);
  console.log("\n=== promise", p.at, "object=", JSON.stringify(p.object));
  for (const ep of later.slice(0, 40)) {
    const ref = extractAffectReferent(ep.userStance) || extractAffectReferent(ep.object) || "这件事";
    if (ref !== p.object) continue;
    console.log("  later ep", ep.at, "kind=", ep.kind, "repaired=", episodeRepaired(ep), "out=", String(ep.outcome).slice(0, 20), "outFull=", String(ep.outcomeFull ?? "").slice(0, 60));
  }
}
