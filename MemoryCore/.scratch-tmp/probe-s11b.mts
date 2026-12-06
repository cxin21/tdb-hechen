import fs from "node:fs";
import { mineEpisodes } from "../src/core/soul/episode.js";
import { extractAffectReferent } from "../src/core/soul/emotion.js";
import { episodeRepaired } from "../src/core/soul/episode.js";

const corpus = JSON.parse(fs.readFileSync("scripts/fixtures/soul-fulltest-corpus.json", "utf8"));
const wanted = ["ft-s11-kept1", "ft-s11-kept2", "ft-s11-broken"];
const sessions = (corpus.sessions ?? corpus).filter((s: any) => wanted.includes(s.sessionKey));
console.log("sessions found:", sessions.map((s: any) => s.sessionKey).join(","));

const rows: any[] = [];
for (const s of sessions) {
  let i = 0;
  for (const t of s.turns) {
    i += 1;
    rows.push({
      id: s.sessionKey + "-" + i,
      sessionKey: s.sessionKey,
      sessionId: s.sessionKey,
      taskId: "task-ft",
      role: t.role,
      messageText: t.text,
      recordedAt: t.at,
      timestamp: Date.parse(t.at),
      teamId: "team-ft",
      userId: "usr-ft",
      agentId: "agt-ft-yanzhou",
    });
  }
}
rows.sort((a, b) => a.timestamp - b.timestamp);

const eps = mineEpisodes(rows as any, { personName: "何晨" } as any, { windowDays: 4000, maxMessages: 5000 } as any);
console.log("mined episodes:", eps.length);
for (const ep of eps) {
  console.log(
    [
      ep.at,
      ep.sessionId,
      ep.kind,
      "ref=" + JSON.stringify(extractAffectReferent(ep.userStance) || extractAffectReferent(ep.object) || ""),
      "repaired=" + episodeRepaired(ep),
      "u=" + JSON.stringify((ep.userStance ?? "").slice(0, 40)),
      "out=" + JSON.stringify((ep.outcome ?? "").slice(0, 30)),
      "outFull=" + JSON.stringify((ep.outcomeFull ?? "").slice(0, 40)),
    ].join(" | "),
  );
}
