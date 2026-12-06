/**
 * 承诺「没做到」链（临时库，不碰生产）：证明 settlePromises 的 broken 分支真的能落地。
 *
 * 回归背景（2026-11-20，41 用例矩阵 B10）：settlePromises 的 failAt 过滤条件写成
 * `ep.object === p.object`，而 `later` 已经用 referent(ep) === p.object 过滤过一轮 ——
 * episode 行上的 object 列是「谁对我提的要求」（人名或空），承诺的 object 是 referent
 * （人称「他」或可复用情境），两者不同源。比错字段的后果：`没守住` 永远匹配不上，
 * 承诺一辈子停在 open，broken 一条也长不出来。
 *
 * 只用 mkdtemp 临时 sqlite；不联网、不调 LLM（llmCallBudget=0）。
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../../store/sqlite.js";
import type { L0Record } from "../../store/types.js";
import { runSoulMaintenance } from "../worker.js";

const T = { teamId: "t-promise-broken", userId: "u-promise-broken", agentId: "a-promise-broken" };

function l0(id: string, sessionId: string, role: string, text: string, at: string): L0Record {
  return {
    id,
    sessionKey: sessionId,
    sessionId,
    taskId: "task-promise-broken",
    role,
    messageText: text,
    recordedAt: at,
    timestamp: Date.parse(at),
    ...T,
  };
}

const BROKEN_ROWS: L0Record[] = [
  l0("pb-u1", "s-pb-1", "user", "何晨指出这版回归报告又空了，不对", "2026-11-06T03:00:00.000Z"),
  l0("pb-a1", "s-pb-1", "assistant", "我答应过自己：交付前一定把回归报告补齐。", "2026-11-06T03:01:00.000Z"),
  l0("pb-u2", "s-pb-2", "user", "何晨说回归报告这一格还是没写，不对", "2026-11-06T05:00:00.000Z"),
  l0("pb-a2", "s-pb-2", "assistant", "这一格我没守住，回归报告还是空着。", "2026-11-06T05:01:00.000Z"),
];

describe("承诺链：episode 承诺 → soul_promises(open) → open→broken（source=evidence）", () => {
  it("同一对象后来说「没守住」时，承诺迁到 broken 而不是永远 open", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "soul-promise-broken-"));
    const store = new VectorStore(path.join(dir, "vectors.db"), 0);
    try {
      store.init();
      if (store.isDegraded()) throw new Error("临时库初始化降级");

      for (const r of BROKEN_ROWS) store.upsertL0(r, undefined);
      const rep = await runSoulMaintenance({
        store,
        tenant: T,
        now: "2026-11-07T09:00:00.000Z",
        config: { episodeWindowDays: 30, updateIntervalHours: 0, personName: "何晨" },
        trigger: "manual",
        llmCallBudget: 0,
      });

      expect(rep.promises?.broken ?? 0).toBeGreaterThanOrEqual(1);
      const all = store.listSoulPromises(T, { limit: 50 });
      expect(all).toHaveLength(1);
      expect(all[0]!.status).toBe("broken");
      expect(all[0]!.content).toContain("我答应过自己");

      const events = store.readSoulPromiseEvents(T, all[0]!.promiseId);
      const settle = events.find((e) => e.fromStatus === "open" && e.toStatus === "broken");
      expect(settle?.source).toBe("evidence");
      expect(settle?.note ?? "").toContain("episode-history settle");
      expect(events.some((e) => e.source === "proposal")).toBe(false);

      // 幂等：再跑一轮不得重复迁移、不得把 broken 改回 open。
      const rep2 = await runSoulMaintenance({
        store,
        tenant: T,
        now: "2026-11-07T10:00:00.000Z",
        config: { episodeWindowDays: 30, updateIntervalHours: 0, personName: "何晨" },
        trigger: "manual",
        llmCallBudget: 0,
      });
      expect(rep2.promises?.created ?? 0).toBe(0);
      expect(store.listSoulPromises(T, { limit: 50 })[0]!.status).toBe("broken");
      expect(store.readSoulPromiseEvents(T, all[0]!.promiseId)).toHaveLength(events.length);
    } finally {
      try {
        store.close();
      } catch {
        /* 已关闭 */
      }
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
