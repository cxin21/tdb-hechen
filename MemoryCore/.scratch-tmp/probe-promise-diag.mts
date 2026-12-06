import { DatabaseSync } from "node:sqlite";
import { factsFromEpisode, settlePromises } from "../src/core/soul/history.js";
import { episodeRepaired } from "../src/core/soul/episode.js";
import { extractAffectReferent } from "../src/core/soul/emotion.js";
import type { SoulEpisode } from "../src/core/soul/types.js";

const db = new DatabaseSync("D:/TDB/td-agemem/.scratch/soul-fulltest/r34-db2.db", { readOnly: true });
const rows = db.prepare("SELECT * FROM soul_episodes ORDER BY at").all() as any[];
const eps: SoulEpisode[] = rows.map((r) => ({
  episodeId: String(r.episode_id),
  at: String(r.at),
  day: String(r.day ?? ""),
  kind: r.kind,
  title: String(r.title ?? ""),
  object: String(r.object ?? ""),
  participants: JSON.parse(String(r.participants_json ?? "[]")),
  userStance: String(r.user_stance ?? ""),
  agentStance: String(r.agent_stance ?? ""),
  cost: String(r.cost ?? ""),
  outcome: String(r.outcome ?? ""),
  outcomeFull: String(r.outcome_full ?? ""),
  agentStanceFull: String(r.agent_stance_full ?? ""),
  valence: Number(r.valence ?? 0),
  arousal: Number(r.arousal ?? 0),
  intensity: Number(r.intensity ?? 0),
  evidenceIds: JSON.parse(String(r.evidence_json ?? "[]")),
  sessionId: String(r.session_id ?? ""),
  quote: { recordId: "", text: "" },
  affectSource: String(r.affect_source ?? ""),
}) as SoulEpisode);

const facts = eps.flatMap(factsFromEpisode);
const settled = settlePromises(facts, eps);
const promises = settled.filter((f) => f.kind === "promise");
console.log("episodes:", eps.length, "facts:", facts.length, "promises:", promises.length);
for (const p of promises) {
  const pEp = eps.find((e) => e.episodeId === p.episodeIds[0]);
  const sess = pEp?.sessionId ?? "";
  const cand = eps.filter((e) => e.at > p.at && (extractAffectReferent(e.userStance) === p.object || (sess !== "" && e.sessionId === sess)));
  console.log("---");
  console.log("obj=" + JSON.stringify(p.object), "at=" + p.at, "sess=" + sess, "fulfillment=" + p.fulfillment);
  console.log("text=" + p.text.slice(0, 60));
  for (const e of cand) {
    console.log("   cand", e.at, e.sessionId, "rep=" + episodeRepaired(e), "u=" + JSON.stringify((e.userStance ?? "").slice(0, 24)), "outFull=" + JSON.stringify((e.outcomeFull ?? "").slice(0, 40)));
  }
}
