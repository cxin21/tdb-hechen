/** 判据6 第 5 段探针：本轮事件 → 下一轮卡正文锚句变档（临时库） */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../src/core/store/sqlite.js";
import { runSoulMaintenance } from "../src/core/soul/worker.js";
import { assembleSoulCard } from "../src/core/soul/card-service.js";

const T = { teamId: "t-e2e", userId: "u-e2e", agentId: "a-e2e" };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "soul-r6-"));
const store = new VectorStore(path.join(dir, "vectors.db"), 0);
store.init();
if (store.isDegraded()) throw new Error("degraded");

let seq = 0;
function seed(session: string, role: "user" | "assistant", text: string, at: string) {
  seq += 1;
  store.upsertL0({ id: session + "-" + seq, sessionKey: session, sessionId: session, teamId: T.teamId, userId: T.userId, agentId: T.agentId, role, messageText: text, recordedAt: at, timestamp: Date.parse(at) }, undefined);
}

const NOW1 = "2026-11-01T02:00:00.000Z";
seed("s1", "assistant", "已改好", "2026-11-01T00:00:00.000Z");
seed("s1", "user", "这个按钮的选中态不对，你改坏了", "2026-11-01T00:01:00.000Z");
seed("s1", "assistant", "我漏了，这就补上。", "2026-11-01T00:02:00.000Z");
seed("s2", "assistant", "我先看看", "2026-11-01T00:03:00.000Z");
seed("s2", "user", "不对啊，我记得之前不是这样设计的，你换一种方案吧", "2026-11-01T00:04:00.000Z");
seed("s2", "assistant", "我先看一下", "2026-11-01T00:05:00.000Z");

const r1 = await runSoulMaintenance({ store, tenant: T, now: NOW1, config: { episodeWindowDays: 30, updateIntervalHours: 0 }, trigger: "manual", llmCallBudget: 0 });
console.log("R1 report", JSON.stringify({ episodes: r1.episodes, mood: (r1 as any).mood }));
const st1 = await store.readSoulState?.(T);
const md1 = await store.readSoulMoodState?.(T);
console.log("R1 state", JSON.stringify(st1));
console.log("R1 mood", JSON.stringify(md1));
const c1 = await assembleSoulCard({ store, tenant: T, now: NOW1, persist: true });
console.log("R1 anchor", JSON.stringify(c1.anchor));
console.log("R1 card tail:\n" + c1.text);