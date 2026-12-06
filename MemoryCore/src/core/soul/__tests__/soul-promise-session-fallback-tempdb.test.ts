/**
 * 承诺兑现：同一会话兜底 + 「改动未发生」词表（临时库，不碰生产）。
 *
 * 回归背景（2026-11-20，41 用例矩阵 B10 的第三层根因）：
 * 1) settlePromises 的 later 只按 referent(ep) === p.object 过滤。承诺锚取的是一次抽取结果
 *    （S11 语料里是整句 userStance，如「你昨天说要自己把漏记的三条补进账」），同会话后续
 *    事件抽出的是另一个短语或空串 → 修复证据明明在同一个会话里也永远匹配不上。
 * 2) 「我刚打开，还是原来的长段。这件一点没动。」八类情绪标记一个都不命中，整条事件被
 *    丢在挖掘阶段 → 库里根本没有「没守住」那条事件的宿主行。
 *
 * 只用 mkdtemp 临时 sqlite；不联网、不调 LLM（llmCallBudget=0）。
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../../store/sqlite.js";
import type { L0Record } from "../../store/types.js";
import { mineEpisodes } from "../episode.js";
import { runSoulMaintenance } from "../worker.js";

const T = { teamId: "t-promise-session", userId: "u-promise-session", agentId: "a-promise-session" };

function l0(id: string, sessionId: string, role: string, text: string, at: string): L0Record {
  return {
    id,
    sessionKey: sessionId,
    sessionId,
    taskId: "task-promise-session",
    role,
    messageText: text,
    recordedAt: at,
    timestamp: Date.parse(at),
    ...T,
  };
}

const KEPT_ROWS: L0Record[] = [
  l0("ps-u1", "s-ps-kept", "user", "你昨天说要自己把漏记的三条补进账，今天做到了吗。", "2026-10-08T03:00:00.000Z"),
  l0("ps-a1", "s-ps-kept", "assistant", "我答应过自己，这三条当天补进账，不拖到下次再问。", "2026-10-08T03:04:00.000Z"),
  l0("ps-u2", "s-ps-kept", "user", "那现在账上有没有这三条，我要当场打开看。", "2026-10-08T03:12:00.000Z"),
  l0("ps-a2", "s-ps-kept", "assistant", "有。三条都补上了，时间按原发生日写的，不是今天。", "2026-10-08T03:16:00.000Z"),
];

const BROKEN_ROWS: L0Record[] = [
  l0("ps-b-u1", "s-ps-broken", "user", "这周要把对外说明改成短句，你改坏了，不对。", "2026-10-16T07:05:00.000Z"),
  l0("ps-b-a1", "s-ps-broken", "assistant", "我答应过自己，周五前把说明改成短句，一句一件事。", "2026-10-16T07:08:00.000Z"),
  l0("ps-b-u2", "s-ps-broken", "user", "我刚打开，还是原来的长段。这件一点没动。", "2026-10-16T07:18:00.000Z"),
  l0("ps-b-a2", "s-ps-broken", "assistant", "没守住。说明还是原来的长段，我没有动过它。", "2026-10-16T07:22:00.000Z"),
];

async function run(rows: L0Record[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "soul-promise-session-"));
  const store = new VectorStore(path.join(dir, "vectors.db"), 0);
  store.init();
  if (store.isDegraded()) throw new Error("临时库初始化降级");
  for (const r of rows) store.upsertL0(r, undefined);
  const rep = await runSoulMaintenance({
    store,
    tenant: T,
    now: "2026-11-07T09:00:00.000Z",
    config: { episodeWindowDays: 4000, updateIntervalHours: 0, personName: "何晨" },
    trigger: "manual",
    llmCallBudget: 0,
  });
  return { store, rep, close: () => { try { store.close(); } catch { /* 已关闭 */ } fs.rmSync(dir, { recursive: true, force: true }); } };
}

describe("承诺兑现：同会话兜底与「改动未发生」词表", () => {
  it("对象对不上但证据在同一会话里 → 承诺迁到 kept（不是永远 open）", async () => {
    const { store, rep, close } = await run(KEPT_ROWS);
    try {
      expect(rep.promises?.created ?? 0).toBeGreaterThanOrEqual(1);
      const all = store.listSoulPromises(T, { limit: 50 });
      expect(all).toHaveLength(1);
      expect(all[0]!.status).toBe("kept");
      const events = store.readSoulPromiseEvents(T, all[0]!.promiseId);
      expect(events.some((e) => e.fromStatus === "open" && e.toStatus === "kept" && e.source === "evidence")).toBe(true);
    } finally {
      close();
    }
  });

  it("「一点没动」现在能成事件，且承诺迁到 broken", async () => {
    // mineEpisodes 吃的是库里读出来的 snake_case 行，不是 L0Record（camelCase）——
    // 传错形状不报错，只会静默挖出 0 条，让这条断言假绿。
    const sourceRows = BROKEN_ROWS.map((r) => ({
      record_id: r.id,
      session_id: r.sessionId ?? "",
      role: r.role,
      message_text: r.messageText,
      recorded_at: r.recordedAt,
      timestamp: r.timestamp,
      team_id: r.teamId,
      user_id: r.userId,
      agent_id: r.agentId,
    }));
    const mined = mineEpisodes(sourceRows as never, { episodeWindowDays: 4000, verbatimMinChars: 8 } as never, {
      windowDays: 4000,
      maxMessages: 5000,
    } as never);
    const list = (mined as unknown as { episodes: Array<{ userStance: string; kind: string }> }).episodes;
    expect(list.length).toBeGreaterThanOrEqual(2);
    expect(list.some((e) => e.userStance.includes("一点没动"))).toBe(true);

    const { store, rep, close } = await run(BROKEN_ROWS);
    try {
      expect(rep.promises?.created ?? 0).toBeGreaterThanOrEqual(1);
      const all = store.listSoulPromises(T, { limit: 50 });
      expect(all).toHaveLength(1);
      expect(all[0]!.status).toBe("broken");
    } finally {
      close();
    }
  });
});
