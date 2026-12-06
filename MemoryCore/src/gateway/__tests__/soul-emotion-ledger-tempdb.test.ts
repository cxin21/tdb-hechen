/**
 * ADR-0032 E9 / 判据3、判据8：到账账本（soul_emotion_turns）的落地测试（临时库）。
 *
 * 三件事一起证，因为它们本来就是同一条链：
 *   1. POST /v3/soul/turn 真跑一次自评 → 读数两行 + 账本一行 hit（同一 turnId 重放仍是一行）；
 *   2. 模型失败/没配模型 → 账本一行 miss，而读数表**一行都不写**（不留假读数）；
 *   3. 同一份账本能被 /v3/soul/emotion/trace 读出来，每行都 join 得回 (turnId, asOf, 读数)。
 *
 * 只用 mkdtemp 临时 sqlite；runner 是假的，不联网。
 */
import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ServerResponse } from "node:http";
import { VectorStore } from "../../core/store/sqlite.js";
import { buildSoulTurn, parseSoulTurnBody } from "../soul-turn-endpoint.js";
import { handleSoulEmotionTraceRoute } from "../soul-emotion-trace-endpoint.js";

const T = { teamId: "t-turn", userId: "u-turn", agentId: "a-turn" };
/** body 用 team/user/agent 三个键；T 是 normalize 之后的租户形状，别混。 */
const BODY_TENANT = { team: "t-turn", user: "u-turn", agent: "a-turn" };
const NOW = "2026-12-07T01:00:00.000Z";
const MSG = "召回又把不相关的记忆塞进来了，你是不是又没跑测试就推了？";
const GOOD = JSON.stringify({
  before: { label: "心里有点悬着", valence: -0.2, arousal: 0.3 },
  after: { label: "被这句话戳得有点窘", valence: -0.45, arousal: 0.55 },
  trigger: { quote: "又没跑测试就推了", referent: "他指出的这次推送" },
});

function newStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "soul-emotion-ledger-"));
  const store = new VectorStore(path.join(dir, "vectors.db"), 0);
  store.init();
  if (store.isDegraded()) throw new Error("临时库初始化降级");
  return store;
}

function runner(text: string) {
  return {
    run: vi.fn(async () => {
      if (text === "throw") throw new Error("upstream 502");
      return text;
    }),
  };
}

function payload(turnId: string, message = MSG) {
  const parsed = parseSoulTurnBody({ ...BODY_TENANT, session: "s-1", turnId, message, person: "他" });
  if (typeof parsed === "string") throw new Error(parsed);
  return parsed;
}

describe("到账账本：每轮自评留一行，缺席也留（ADR-0032 E9）", () => {
  it("命中：读数两行 + 账本一行 hit；同一 turnId 重放不翻倍", async () => {
    const store = newStore();
    try {
      const deps = { getStore: () => store, getLlmRunner: () => runner(GOOD), logger: { warn: () => {} } };
      const first = await buildSoulTurn(payload("turn-hit"), deps, NOW);
      expect(first.ok).toBe(true);
      expect(store.listSoulEmotions(T, { phase: "before", limit: 10 }).length).toBe(1);
      expect(store.listSoulEmotions(T, { phase: "after", limit: 10 }).length).toBe(1);
      const ledger = store.listSoulEmotionTurns(T);
      expect(ledger.length).toBe(1);
      expect(ledger[0]!.status).toBe("hit");
      expect(ledger[0]!.turnId).toBe("turn-hit");
      expect(ledger[0]!.sessionId).toBe("s-1");
      // 同一轮重放（网络重试/插件重投）：主键挡住，读数与账本都不翻倍。
      await buildSoulTurn(payload("turn-hit"), deps, NOW);
      expect(store.listSoulEmotionTurns(T).length).toBe(1);
      expect(store.listSoulEmotions(T, { limit: 10 }).length).toBe(2);
    } finally {
      store.close();
    }
  });

  it("模型失败：账本一行 miss + 原因码，读数表一行都不写（判据8）", async () => {
    const store = newStore();
    try {
      const deps = { getStore: () => store, getLlmRunner: () => runner("throw"), logger: { warn: () => {} } };
      const out = await buildSoulTurn(payload("turn-miss"), deps, NOW);
      expect(out.ok).toBe(true);
      expect((out as unknown as { data: { emotionMiss?: string } }).data.emotionMiss).toBe("llm-error");
      expect(store.listSoulEmotions(T, { limit: 10 }).length).toBe(0);
      const ledger = store.listSoulEmotionTurns(T);
      expect(ledger.length).toBe(1);
      expect(ledger[0]!.status).toBe("miss");
      expect(ledger[0]!.miss).toBe("llm-error");
      expect(ledger[0]!.traceId).toBeNull();
    } finally {
      store.close();
    }
  });

  it("没有原话的回合记 no-message，且不调模型", async () => {
    const store = newStore();
    try {
      const r = runner(GOOD);
      const deps = { getStore: () => store, getLlmRunner: () => r, logger: { warn: () => {} } };
      const out = await buildSoulTurn(payload("turn-empty", ""), deps, NOW);
      expect((out as unknown as { data: { emotionMiss?: string } }).data.emotionMiss).toBe("no-message");
      expect(r.run).not.toHaveBeenCalled();
      expect(store.listSoulEmotionTurns(T)[0]!.miss).toBe("no-message");
    } finally {
      store.close();
    }
  });

  it("trace 能读出同一份账本：命中轮带 before/after，缺席轮 after 为 null", async () => {
    const store = newStore();
    try {
      const okDeps = { getStore: () => store, getLlmRunner: () => runner(GOOD), logger: { warn: () => {} } };
      await buildSoulTurn(payload("turn-hit"), okDeps, "2026-12-07T00:40:00.000Z");
      const badDeps = { getStore: () => store, getLlmRunner: () => runner("throw"), logger: { warn: () => {} } };
      await buildSoulTurn(payload("turn-miss"), badDeps, "2026-12-07T00:50:00.000Z");

      const sendJson = vi.fn();
      const handled = await handleSoulEmotionTraceRoute(
        new URL("/v3/soul/emotion/trace?team=t-turn&user=u-turn&agent=a-turn&hours=24", "http://localhost"),
        "GET",
        sendJson,
        {} as ServerResponse,
        { getStore: () => store, now: () => NOW },
      );
      expect(handled).toBe(true);
      const [, status, body] = sendJson.mock.calls[0] as [unknown, number, { data: Record<string, unknown> }];
      expect(status).toBe(200);
      const turns = body.data.turns as Array<Record<string, unknown>>;
      expect(turns.map((t) => t.turnId)).toEqual(["turn-miss", "turn-hit"]);
      expect(turns[0]!.status).toBe("miss");
      expect(turns[0]!.after).toBeNull();
      const after = turns[1]!.after as Record<string, unknown>;
      // 判据3：这一行 join 得回 (turnId, asOf, 读数)，且原话是他说过的那一句。
      expect(after.at).toBe("2026-12-07T00:40:00.000Z");
      expect(after.label).toBe("被这句话戳得有点窘");
      expect(after.evidenceQuote).toBe("又没跑测试就推了");
      const stats = body.data.stats as Record<string, unknown>;
      expect(stats.status).toBe("ok");
      expect(stats.total).toBe(2);
      expect(stats.hits).toBe(1);
      expect(stats.hitRate).toBe(0.5);
      expect(stats.byMiss).toEqual({ "llm-error": 1 });
    } finally {
      store.close();
    }
  });

  it("账本按租户隔离，且 miss 原因为空时统计记成 unknown（不吞）", async () => {
    const store = newStore();
    try {
      const other = { teamId: "t-other", userId: "u-turn", agentId: "a-turn" };
      store.recordSoulEmotionTurn(T, { turnId: "t1", at: "2026-12-07T00:10:00.000Z", status: "hit" });
      store.recordSoulEmotionTurn(T, { turnId: "t2", at: "2026-12-07T00:20:00.000Z", status: "miss" });
      store.recordSoulEmotionTurn(other, { turnId: "t3", at: "2026-12-07T00:30:00.000Z", status: "hit" });
      const mine = store.listSoulEmotionTurns(T);
      expect(mine.map((r) => r.turnId)).toEqual(["t2", "t1"]);
      const stats = store.emotionTurnStats(T);
      expect(stats).toMatchObject({ total: 2, hits: 1, misses: 1 });
      expect(stats.byMiss).toEqual({ unknown: 1 });
      expect(store.emotionTurnStats(other)).toMatchObject({ total: 1, hits: 1, misses: 0 });
      // 空 turnId 不写行：主键是 turnId，空主键会把所有缺 id 的轮次压成一行。
      expect(store.recordSoulEmotionTurn(T, { turnId: "", at: NOW, status: "miss" }).inserted).toBe(0);
    } finally {
      store.close();
    }
  });
});
