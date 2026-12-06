import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../src/core/store/sqlite.js";
import { runSoulMaintenance } from "../src/core/soul/worker.js";
import { assembleSoulCard } from "../src/core/soul/card-service.js";

const T = { teamId: "t-ab", userId: "u-ab", agentId: "a-ab" };
const NOW1 = "2026-11-01T02:00:00.000Z";
const NOW2 = "2026-11-02T02:00:00.000Z";

async function arm(name: string, withPositive: boolean) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "soul-ab-"));
  const store = new VectorStore(path.join(dir, "vectors.db"), 0);
  store.init();
  if (store.isDegraded()) throw new Error("degraded");
  let seq = 0;
  const seed = (session: string, role: "user" | "assistant", text: string, at: string) => {
    seq += 1;
    store.upsertL0({ id: session + "-" + seq, sessionKey: session, sessionId: session, teamId: T.teamId, userId: T.userId, agentId: T.agentId, role, messageText: text, recordedAt: at, timestamp: Date.parse(at) }, undefined);
  };
  seed("s1", "assistant", "已改好", "2026-11-01T00:00:00.000Z");
  seed("s1", "user", "这个按钮的选中态不对，你改坏了", "2026-11-01T00:01:00.000Z");
  seed("s1", "assistant", "我漏了，这就补上。", "2026-11-01T00:02:00.000Z");
  seed("s2", "assistant", "我先看看", "2026-11-01T00:03:00.000Z");
  seed("s2", "user", "不对啊，我记得之前不是这样设计的，你换一种方案吧", "2026-11-01T00:04:00.000Z");
  seed("s2", "assistant", "我先看一下", "2026-11-01T00:05:00.000Z");
  await runSoulMaintenance({ store, tenant: T, now: NOW1, config: { episodeWindowDays: 30, updateIntervalHours: 0 }, trigger: "manual", llmCallBudget: 0 });
  const c1 = await assembleSoulCard({ store, tenant: T, now: NOW1, persist: true });
  if (withPositive) {
    seed("s3", "assistant", "已改", "2026-11-02T00:00:00.000Z");
    seed("s3", "user", "这次改得好，不错", "2026-11-02T00:01:00.000Z");
    seed("s3", "assistant", "收到", "2026-11-02T00:02:00.000Z");
    seed("s4", "assistant", "改完了", "2026-11-02T00:03:00.000Z");
    seed("s4", "user", "辛苦了，这次改得好", "2026-11-02T00:04:00.000Z");
    seed("s4", "assistant", "我补上了，已经按原话重做", "2026-11-02T00:05:00.000Z");
    seed("s5", "assistant", "改了", "2026-11-02T00:06:00.000Z");
    seed("s5", "user", "用这个方案，彻底执行！！！", "2026-11-02T00:07:00.000Z");
    seed("s5", "assistant", "我补上了，已经按原话重做", "2026-11-02T00:08:00.000Z");
  }
  const r2 = await runSoulMaintenance({ store, tenant: T, now: NOW2, config: { episodeWindowDays: 30, updateIntervalHours: 0 }, trigger: "manual", llmCallBudget: 0 });
  const st2 = await store.readSoulState?.(T);
  const c2 = await assembleSoulCard({ store, tenant: T, now: NOW2, persist: true });
  console.log("[" + name + "] R1 anchor:", JSON.stringify(c1.anchor.text));
  console.log("[" + name + "] R2 v=" + st2?.valence?.toFixed(4) + " base=" + st2?.baselineValence?.toFixed(4) + " dv=" + ((st2?.valence ?? 0) - (st2?.baselineValence ?? 0)).toFixed(4));
  console.log("[" + name + "] R2 anchor:", JSON.stringify(c2.anchor.text));
  console.log("[" + name + "] R1->R2 changed:", c1.anchor.text !== c2.anchor.text);
  return c2.anchor.text;
}

const a = await arm("A(有正面事件)", true);
const b = await arm("B(无新事件)", false);
console.log("A vs B 不同:", a !== b);
console.log("A:", JSON.stringify(a));
console.log("B:", JSON.stringify(b));