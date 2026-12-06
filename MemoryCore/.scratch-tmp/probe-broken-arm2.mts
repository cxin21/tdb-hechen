import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../src/core/store/sqlite.js";
import { runSoulMaintenance } from "../src/core/soul/worker.js";
import { factsFromEpisode, settlePromises } from "../src/core/soul/history.js";

const T = { teamId: "team-ft", userId: "usr-ft", agentId: "agt-ft-yanzhou" };
const l0 = (id, sid, role, text, at) => ({ id, sessionKey: sid, sessionId: sid, taskId: "task-x", role, messageText: text, recordedAt: at, timestamp: Date.parse(at), ...T });

const CASES = {
  BROKEN_1: [
    l0("b1-u1", "s-b1", "user", "何辰指出这版回归报告又空了，不对", "2026-11-06T03:00:00.000Z"),
    l0("b1-a1", "s-b1", "assistant", "我答应过自己：交付前一定把回归报告补齐。", "2026-11-06T03:01:00.000Z"),
    l0("b1-u2", "s-b2", "user", "何辰说回归报告这一格还是没写，不对", "2026-11-06T05:00:00.000Z"),
    l0("b1-a2", "s-b2", "assistant", "这一格我没守住，回归报告还是空着。", "2026-11-06T05:01:00.000Z"),
  ],
};

for (const [name, rows] of Object.entries(CASES)) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "probe-bk-"));
  const store = new VectorStore(path.join(dir, "vectors.db"), 0);
  store.init();
  for (const r of rows) store.upsertL0(r, undefined);
  const rep = await runSoulMaintenance({ store, tenant: T, now: "2026-11-07T09:00:00.000Z", config: { episodeWindowDays: 30, updateIntervalHours: 0, personName: "何辰" }, trigger: "manual", llmCallBudget: 0 });
  const eps = store.listSoulEpisodes ? store.listSoulEpisodes(T, { limit: 20 }) : [];
  console.log(name, "promises=", JSON.stringify(rep.promises), "episodes=", eps.length);
  for (const ep of eps) {
    const f = factsFromEpisode(ep);
    console.log("  EP kind=" + ep.kind, "val=" + ep.valence, "us=" + JSON.stringify((ep.userStance ?? "").slice(0,30)), "as=" + JSON.stringify((ep.agentStance ?? "").slice(0,30)), "oc=" + JSON.stringify((ep.outcome ?? "").slice(0,30)));
    console.log("   facts:", JSON.stringify(f.map((x) => x.kind + "|" + x.text.slice(0, 46))));
  }
  const settled = settlePromises(eps.flatMap(factsFromEpisode), eps);
  console.log("  settled:", JSON.stringify(settled.filter((x) => x.kind === "promise").map((x) => (x.fulfillment ?? "?") + "|" + x.text.slice(0, 30))));
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
