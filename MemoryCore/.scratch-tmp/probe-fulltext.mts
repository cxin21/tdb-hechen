import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../src/core/store/sqlite.js";
import { runSoulMaintenance } from "../src/core/soul/worker.js";

const T = { teamId: "t-probe-full", userId: "u-probe-full", agentId: "a-probe-full" };
function l0(id: string, sessionId: string, role: string, text: string, at: string) {
  return { id, sessionKey: sessionId, sessionId, taskId: "task-probe", role, messageText: text, recordedAt: at, timestamp: Date.parse(at), ...T } as any;
}
const ROWS = [
  l0("pf-u1", "s-pf-1", "user", "何晨指出这版回归报告又空了，不对", "2026-11-06T03:00:00.000Z"),
  l0("pf-a1", "s-pf-1", "assistant", "我答应过自己：交付前一定把回归报告补齐。", "2026-11-06T03:01:00.000Z"),
  l0("pf-u2", "s-pf-2", "user", "何晨说回归报告那一格还是空的，不对", "2026-11-06T05:00:00.000Z"),
  l0("pf-a2", "s-pf-2", "assistant", "有。三条都补上了，时间按原发生日写的，不是今天。", "2026-11-06T05:01:00.000Z"),
];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "probe-full-"));
const store = new VectorStore(path.join(dir, "vectors.db"), 0);
store.init();
for (const r of ROWS) store.upsertL0(r, undefined);
const rep = await runSoulMaintenance({ store, tenant: T, now: "2026-11-07T09:00:00.000Z", config: { episodeWindowDays: 30, updateIntervalHours: 0, personName: "何晨" } as any, trigger: "manual", llmCallBudget: 0 });
console.log("report promises", JSON.stringify(rep.promises), "episodes mined", rep.episodes);
const eps = store.listSoulEpisodes(T, { limit: 50 });
console.log("episodes", eps.length);
for (const e of eps) console.log(JSON.stringify({ id: e.episodeId, kind: e.kind, obj: e.object, stance: e.agentStance, out: e.outcome, outFull: e.outcomeFull, stanceFull: e.agentStanceFull }));
const ps = store.listSoulPromises(T, { limit: 50 });
console.log("promises", JSON.stringify(ps));
store.close();
fs.rmSync(dir, { recursive: true, force: true });
