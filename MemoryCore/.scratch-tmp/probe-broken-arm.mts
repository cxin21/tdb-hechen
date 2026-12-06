import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../src/core/store/sqlite.js";
import { runSoulMaintenance } from "../src/core/soul/worker.js";
import { factsFromEpisode } from "../src/core/soul/history.js";

const T = { teamId: "team-ft", userId: "usr-ft", agentId: "agt-ft-yanzhou" };
const l0 = (id, sid, role, text, at) => ({ id, sessionKey: sid, sessionId: sid, taskId: "task-x", role, messageText: text, recordedAt: at, timestamp: Date.parse(at), ...T });
const rows = [
  l0("b-u1", "s-b1", "user", "何辰指出这版回归报告又空了", "2026-11-06T03:00:00.000Z"),
  l0("b-a1", "s-b1", "assistant", "我答应过自己：交付前一定把回归报告补齐。", "2026-11-06T03:01:00.000Z"),
  l0("b-u2", "s-b2", "user", "何辰说回归报告这一格还是空的", "2026-11-06T05:00:00.000Z"),
  l0("b-a2", "s-b2", "assistant", "这一格我没守住，回归报告还是空着。", "2026-11-06T05:01:00.000Z"),
];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "probe-broken-"));
const store = new VectorStore(path.join(dir, "vectors.db"), 0);
store.init();
for (const r of rows) store.upsertL0(r, undefined);
const rep = await runSoulMaintenance({ store, tenant: T, now: "2026-11-06T09:00:00.000Z", config: { episodeWindowDays: 30, updateIntervalHours: 0, personName: "何辰" }, trigger: "manual", llmCallBudget: 0 });
const eps = store.listSoulEpisodes ? store.listSoulEpisodes(T, { limit: 20 }) : [];
console.log("report.promises", JSON.stringify(rep.promises), "episodes", eps.length);
for (const ep of eps) {
  console.log("EP", ep.at, "kind=" + ep.kind, "val=" + ep.valence, "userStance=" + JSON.stringify((ep.userStance ?? "").slice(0, 40)), "agentStance=" + JSON.stringify((ep.agentStance ?? "").slice(0, 40)), "outcome=" + JSON.stringify((ep.outcome ?? "").slice(0, 40)));
  const fs2 = factsFromEpisode(ep);
  console.log("  facts", JSON.stringify(fs2.map((f) => f.kind + "|" + f.text.slice(0, 40))));
}
store.close();
fs.rmSync(dir, { recursive: true, force: true });
