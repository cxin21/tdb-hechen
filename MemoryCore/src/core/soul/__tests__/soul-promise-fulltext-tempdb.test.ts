/**
 * 承诺「做到」链的全文判据（临时库，不碰生产）：证明 episode 的全文列真的救了 kept 分支。
 *
 * 回归背景（2026-11-20，41 用例矩阵 B10 第二层根因）：episode 挖掘把「下一条我的回复」
 * 截成首句存进 outcome（MemoryCore/src/core/soul/episode.ts:793），而修复判据
 * REPAIRED_STANCE 要匹配「补上了 / 已按 / 改完」。真实语料里这句话常在第二句：
 *
 *   「有。三条都补上了，时间按原发生日写的，不是今天。」
 *
 * 首句只有「有」→ episodeRepaired 恒 false → 承诺永远停在 open，kept 长不出来。
 * 修法是给 episode 加 agent_stance_full / outcome_full 两列（截 400 字），
 * 判据优先读全文、缺列回落首句。本用例锁的就是「修复措辞不在首句」这一种。
 *
 * 只用 mkdtemp 临时 sqlite；不联网、不调 LLM（llmCallBudget=0）。
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../../store/sqlite.js";
import type { L0Record } from "../../store/types.js";
import { episodeRepaired } from "../episode.js";
import { runSoulMaintenance } from "../worker.js";

const T = { teamId: "t-promise-full", userId: "u-promise-full", agentId: "a-promise-full" };

function l0(id: string, sessionId: string, role: string, text: string, at: string): L0Record {
  return {
    id,
    sessionKey: sessionId,
    sessionId,
    taskId: "task-promise-full",
    role,
    messageText: text,
    recordedAt: at,
    timestamp: Date.parse(at),
    ...T,
  };
}

// 修复措辞全在第二句：只看首句就判不出「已修」。
const KEPT_ROWS: L0Record[] = [
  l0("pf-u1", "s-pf-1", "user", "何晨指出这版回归报告又空了，不对", "2026-11-06T03:00:00.000Z"),
  l0("pf-a1", "s-pf-1", "assistant", "我答应过自己：交付前一定把回归报告补齐。", "2026-11-06T03:01:00.000Z"),
  // 第二句必须带纠正标记（「不对」），否则这一段挖不出 episode：事件源要的是一条被当面指出的事，
  // 「只是问一句」不构成事件。这条约束是探针实测出来的，不是猜的。
  l0("pf-u2", "s-pf-2", "user", "何晨说回归报告那一格还是空的，不对", "2026-11-06T05:00:00.000Z"),
  l0("pf-a2", "s-pf-2", "assistant", "有。三条都补上了，时间按原发生日写的，不是今天。", "2026-11-06T05:01:00.000Z"),
];

describe("承诺链：修复措辞不在首句时仍判为 kept（全文列）", () => {
  it("episodeRepaired 读全文：首句「有」不算修复，第二句「补上了」才算", () => {
    // 纯函数层：先锁住「首句判不出、全文判得出」这一条，不依赖存储。
    expect(episodeRepaired({ outcome: "有" })).toBe(false);
    expect(episodeRepaired({ outcome: "有", outcomeFull: "有。三条都补上了，时间按原发生日写的，不是今天。" })).toBe(true);
    // 缺列（旧行）回落首句，不得因为 undefined 抛错或误判成修好。
    expect(episodeRepaired({ outcome: "有", outcomeFull: undefined })).toBe(false);
  });

  it("同一对象后来补上了时，承诺迁到 kept 而不是永远 open", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "soul-promise-full-"));
    const store = new VectorStore(path.join(dir, "vectors.db"), 0);
    try {
      store.init();
      if (store.isDegraded()) throw new Error("临时库初始化降级");

      for (const r of KEPT_ROWS) store.upsertL0(r, undefined);
      const rep = await runSoulMaintenance({
        store,
        tenant: T,
        now: "2026-11-07T09:00:00.000Z",
        config: { episodeWindowDays: 30, updateIntervalHours: 0, personName: "何晨" },
        trigger: "manual",
        llmCallBudget: 0,
      });

      // 事件层：全文列真的落库了（新表 + 旧表读面都要能读到）。
      const episodes = store.listSoulEpisodes(T, { limit: 50 });
      const repairedEp = episodes.find((e) => (e.outcomeFull ?? "").includes("补上了"));
      expect(repairedEp).toBeTruthy();
      expect(repairedEp!.outcome).toBe("有");
      expect(episodeRepaired(repairedEp!)).toBe(true);

      const promises = store.listSoulPromises(T, { limit: 50 });
      expect(promises.length).toBeGreaterThanOrEqual(1);
      expect(promises[0]!.status).toBe("kept");

      const events = store.readSoulPromiseEvents(T, promises[0]!.promiseId);
      const settle = events.find((e) => e.fromStatus === "open" && e.toStatus === "kept");
      expect(settle?.source).toBe("evidence");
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
