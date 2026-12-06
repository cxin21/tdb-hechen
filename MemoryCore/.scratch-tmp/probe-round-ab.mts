import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../src/core/store/sqlite.js";
import { runSoulMaintenance } from "../src/core/soul/worker.js";
import { assembleSoulCard } from "../src/core/soul/card-service.js";

const T = { teamId: "t-round", userId: "u-round", agentId: "a-round" };
const NOW1 = "2026-11-01T02:00:00.000Z";
const NOW2 = "2026-11-02T02:00:00.000Z";

const ROUND1 = [
  ["s1", "assistant", "已改好", "2026-11-01T00:00:00.000Z"],
  ["s1", "user", "这个按钮的选中态不对，你改坏了", "2026-11-01T00:01:00.000Z"],
  ["s1", "assistant", "我漏了，这就补上。", "2026-11-01T00:02:00.000Z"],
  ["s2", "assistant", "我先看看", "2026-11-01T00:03:00.000Z"],
  ["s2", "user", "不对啊，我记得之前不是这样设计的，你换一种方案吧", "2026-11-01T00:04:00.000Z"],
  ["s2", "assistant", "我先看一下", "2026-11-01T00:05:00.000Z"],
];
const ROUND2 = [
  ["s3", "assistant", "已改", "2026-11-02T00:00:00.000Z"],
  ["s3", "user", "这次改得好，不错", "2026-11-02T00:01:00.000Z"],
  ["s3", "assistant", "收到", "2026-11-02T00:02:00.000Z"],
  ["s4", "assistant", "改完了", "2026-11-02T00:03:00.000Z"],
  ["s4", "user", "辛苦了，这次改得好", "2026-11-02T00:04:00.000Z"],
  ["s4", "assistant", "我补上了，已经按原话重做", "2026-11-02T00:05:00.000Z"],
  ["s5", "assistant", "改了", "2026-11-02T00:06:00.000Z"],
  ["s5", "user", "用这个方案，彻底执行！！！", "2026-11-02T00:07:00.000Z"],
  ["s5", "assistant", "我补上了，已经按原话重做", "2026-11-02T00:08:00.000Z"],
];

let seq = 0;
function seed(store, turns) {
  for (const [session, role, text, at] of turns) {
    seq += 1;
    store.upsertL0({ id: session + "-" + seq, sessionKey: session, sessionId: session, teamId: T.teamId, userId: T.userId, agentId: T.agentId, role, messageText: text, recordedAt: at, timestamp: Date.parse(at) }, undefined);
  }
}
async function tick(store, now) {
  return runSoulMaintenance({ store, tenant: T, now, config: { episodeWindowDays: 30, updateIntervalHours: 0 }, trigger: "manual", llmCallBudget: 0 });
}
const rows = [];
async function arm(tag, withPositive) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "probe-rnd-"));
  const store = new VectorStore(path.join(dir, "vectors.db"), 0);
  store.init();
  seed(store, ROUND1);
  await tick(store, NOW1);
  const s1 = store.readSoulState(T);
  if (withPositive) seed(store, ROUND2);
  await tick(store, NOW2);
  const s2 = store.readSoulState(T);
  const card = await assembleSoulCard({ store, tenant: T, now: NOW2, persist: true });
  rows.push({ tag, n1: s1?.sampleCount, v1: s1?.valence, bv1: s1?.baselineValence, n2: s2?.sampleCount, v2: s2?.valence, bv2: s2?.baselineValence, dv2: s2 && s2.baselineValence != null ? s2.valence - s2.baselineValence : null, anchor: card.anchor?.text });
}
await arm("A(positive)", true);
await arm("B(silent)", false);
for (const r of rows) console.log(JSON.stringify(r));
