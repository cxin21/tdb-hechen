import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../src/core/store/sqlite.js";
import { runSoulMaintenance } from "../src/core/soul/worker.js";

const T = { teamId: "team-ft", userId: "usr-ft", agentId: "agt-ft-yanzhou" };
const l0 = (id, sid, role, text, at) => ({ id, sessionKey: sid, sessionId: sid, taskId: "task-x", role, messageText: text, recordedAt: at, timestamp: Date.parse(at), ...T });

const A = [
  l0("k-u1", "s-k1", "user", "何辰指出这版空行校验不对", "2026-11-05T03:00:00.000Z"),
  l0("k-a1", "s-k1", "assistant", "我答应过自己：以后先跑一遍空行校验再交付。这版我先补校验。", "2026-11-05T03:01:00.000Z"),
  l0("k-u2", "s-k2", "user", "何辰又说空行校验还是不对", "2026-11-05T05:00:00.000Z"),
  l0("k-a2", "s-k2", "assistant", "这次补上了空行校验，先跑了一遍。", "2026-11-05T05:01:00.000Z"),
];
const B = [
  l0("b-u1", "s-b1", "user", "何辰指出这版回归报告又空了", "2026-11-06T03:00:00.000Z"),
  l0("b-a1", "s-b1", "assistant", "我答应过自己：交付前一定把回归报告补齐。", "2026-11-06T03:01:00.000Z"),
  l0("b-u2", "s-b2", "user", "何辰说回归报告这一格还是空的", "2026-11-06T05:00:00.000Z"),
  l0("b-a2", "s-b2", "assistant", "这一格我没守住，回归报告还是空着。", "2026-11-06T05:01:00.000Z"),
];

async function runCase(name, rows) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "probe-pc-"));
  const store = new VectorStore(path.join(dir, "vectors.db"), 0);
  try {
    store.init();
    if (store.isDegraded()) throw new Error("degraded");
    for (const r of rows) store.upsertL0(r, undefined);
    const rep = await runSoulMaintenance({ store, tenant: T, now: "2026-11-06T09:00:00.000Z", config: { episodeWindowDays: 30, updateIntervalHours: 0, personName: "何辰" }, trigger: "manual", llmCallBudget: 0 });
    const out = store.listSoulPromises(T, { limit: 50 }).map((p) => ({ s: p.status, ref: p.refKey, c: p.content.slice(0, 26) }));
    console.log(name, JSON.stringify(rep.promises), JSON.stringify(out));
  } finally { try { store.close(); } catch {} fs.rmSync(dir, { recursive: true, force: true }); }
}
await runCase("KEPT", A);
await runCase("BROKEN", B);
