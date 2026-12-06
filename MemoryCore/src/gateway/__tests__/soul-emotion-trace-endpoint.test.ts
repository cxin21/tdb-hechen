/**
 * ADR-0032 E9：GET /v3/soul/emotion/trace 的合同测试（假 store，不连库）。
 *
 * 这条读面要回答的问题只有一句：「上一小时到底有没有读到读数，没读到是为什么」。
 * 所以测试盯五件事：缺席轮次也在时间轴上、before/after 按 turnId 挂回、
 * 账本缺实现时 stats 显式 skipped、hitRate 在 total=0 时给 null（0/0 不是 0%）、
 * 参数被夹在允许区间里且真的传给了 store。
 */
import { describe, expect, it, vi } from "vitest";
import type { ServerResponse } from "node:http";
import {
  SOUL_EMOTION_TRACE_HOURS_DEFAULT,
  SOUL_EMOTION_TRACE_LIMIT_DEFAULT,
  handleSoulEmotionTraceRoute,
} from "../soul-emotion-trace-endpoint.js";

const res = {} as ServerResponse;
const NOW = "2026-12-07T01:00:00.000Z";

type Row = Record<string, unknown>;

function turn(over: Row): Row {
  return {
    turnId: "t-1",
    at: "2026-12-07T00:50:00.000Z",
    sessionId: "s1",
    status: "hit",
    miss: null,
    traceId: "tr-1",
    ...over,
  };
}

function reading(over: Row): Row {
  return {
    episodeId: "t-1#after",
    at: "2026-12-07T00:50:00.000Z",
    object: "这版推送",
    label: "心里有点悬着",
    valence: -0.3,
    arousal: 0.4,
    intensity: 0.3,
    phase: "after",
    turnId: "t-1",
    evidenceQuote: "又没跑测试就推了",
    templateVersion: "llm-self-appraisal-v1",
    appraisedAt: "2026-12-07T00:50:00.000Z",
    ...over,
  };
}

function makeStore(opts: { turns?: Row[]; readings?: Row[]; stats?: Row | null } = {}) {
  const calls = { turns: [] as unknown[], readings: [] as unknown[], stats: [] as unknown[] };
  const store: Record<string, unknown> = {
    listSoulEmotionTurns: async (tenant: unknown, o: unknown) => {
      calls.turns.push({ tenant, opts: o });
      return opts.turns ?? [];
    },
    listSoulEmotions: async (tenant: unknown, o: unknown) => {
      calls.readings.push({ tenant, opts: o });
      return opts.readings ?? [];
    },
  };
  if (opts.stats !== null) {
    store.emotionTurnStats = async (tenant: unknown, o: unknown) => {
      calls.stats.push({ tenant, opts: o });
      return (
        opts.stats ?? { total: 0, hits: 0, misses: 0, byMiss: {} }
      );
    };
  }
  return { store, calls };
}

async function call(url: string, o: { method?: string; store?: unknown; now?: string } = {}) {
  const sendJson = vi.fn();
  const handled = await handleSoulEmotionTraceRoute(
    new URL(url, "http://localhost"),
    o.method ?? "GET",
    sendJson,
    res,
    { getStore: () => (o.store ?? {}) as never, now: () => o.now ?? NOW },
  );
  const [, status, payload] = (sendJson.mock.calls[0] ?? []) as [unknown, number, unknown];
  return { handled, status, payload: payload as { code: number; data: Record<string, unknown> } };
}

describe("GET /v3/soul/emotion/trace（ADR-0032 E9）", () => {
  it("只认 GET + /v3/soul/emotion/trace，其余交回 dispatch", async () => {
    expect((await call("/v3/soul/emotion/trace", { method: "POST" })).handled).toBe(false);
    expect((await call("/v3/soul/emotion/traces")).handled).toBe(false);
  });

  it("账本没实现时 503：宁可报不可用，也不给一份看起来「零命中」的时间轴", async () => {
    const r = await call("/v3/soul/emotion/trace", { store: { listSoulEmotions: async () => [] } });
    expect(r.handled).toBe(true);
    expect(r.status).toBe(503);
    expect((r.payload as unknown as { message: string }).message).toBe("soul_emotion_trace_unavailable");
  });

  it("200：缺席轮次也在时间轴上，before/after 按 turnId 挂回", async () => {
    const { store } = makeStore({
      turns: [
        turn({ turnId: "t-2", status: "miss", miss: "llm-timeout", traceId: null, at: "2026-12-07T00:58:00.000Z" }),
        turn({ turnId: "t-1" }),
      ],
      readings: [
        reading({ episodeId: "t-1#before", phase: "before", label: "还算稳", valence: 0.1 }),
        reading({}),
        // 旧行没有 phase：没有「这一轮」的身份，挂上去就是猜。
        reading({ episodeId: "old-1", phase: null, turnId: "t-1" }),
      ],
      stats: { total: 2, hits: 1, misses: 1, byMiss: { "llm-timeout": 1 } },
    });
    const r = await call("/v3/soul/emotion/trace", { store });
    expect(r.status).toBe(200);
    const data = r.payload.data as Record<string, unknown>;
    expect((data.window as Record<string, unknown>).hours).toBe(SOUL_EMOTION_TRACE_HOURS_DEFAULT);
    const turns = data.turns as Array<Record<string, unknown>>;
    expect(turns.map((t) => t.turnId)).toEqual(["t-2", "t-1"]);
    // 缺席那轮：痕迹留着（miss 原因码在），读数栏位是 null，不拿上一轮凑。
    expect(turns[0]!.status).toBe("miss");
    expect(turns[0]!.miss).toBe("llm-timeout");
    expect(turns[0]!.after).toBeNull();
    expect(turns[0]!.before).toBeNull();
    // 命中那轮：两段读数都挂回去了，且 label/quote 原样（不给判断）。
    const before = turns[1]!.before as Record<string, unknown>;
    const after = turns[1]!.after as Record<string, unknown>;
    expect(before.label).toBe("还算稳");
    expect(before.evidenceQuote).toBe("又没跑测试就推了");
    expect(after.label).toBe("心里有点悬着");
    const stats = data.stats as Record<string, unknown>;
    expect(stats.status).toBe("ok");
    expect(stats.hitRate).toBe(0.5);
    expect(stats.byMiss).toEqual({ "llm-timeout": 1 });
  });

  it("total=0 时 hitRate 给 null：0/0 不是 0%，写 0 会把「没开始跑」画成「全挂」", async () => {
    const { store } = makeStore({ turns: [], readings: [], stats: { total: 0, hits: 0, misses: 0, byMiss: {} } });
    const r = await call("/v3/soul/emotion/trace", { store });
    const stats = (r.payload.data as Record<string, unknown>).stats as Record<string, unknown>;
    expect(stats.hitRate).toBeNull();
    expect(stats.total).toBe(0);
  });

  it("账本缺 stats 方法时显式 skipped，不冒充 0 命中", async () => {
    const { store } = makeStore({ turns: [turn({})], readings: [], stats: null });
    const r = await call("/v3/soul/emotion/trace", { store });
    const stats = (r.payload.data as Record<string, unknown>).stats as Record<string, unknown>;
    expect(stats.status).toBe("skipped");
  });

  it("参数夹在区间内并真的传给 store（limit/hours → 窗口起点）", async () => {
    const { store, calls } = makeStore({ turns: [], readings: [] });
    await call("/v3/soul/emotion/trace?limit=9999&hours=99999", { store });
    const t = calls.turns[0] as { opts: { limit: number; since: string } };
    expect(t.opts.limit).toBe(200);
    expect(t.opts.since).toBe(new Date(Date.parse(NOW) - 720 * 3600_000).toISOString());
    const r2 = await call("/v3/soul/emotion/trace", { store });
    expect(r2.status).toBe(200);
    const t2 = calls.turns[1] as { opts: { limit: number } };
    expect(t2.opts.limit).toBe(SOUL_EMOTION_TRACE_LIMIT_DEFAULT);
  });

  it("读库抛错时 503 failed：不回落成空清单冒充「没有缺席」", async () => {
    const store = {
      listSoulEmotionTurns: async () => {
        throw new Error("db locked");
      },
      listSoulEmotions: async () => [],
    };
    const r = await call("/v3/soul/emotion/trace", { store, now: NOW });
    expect(r.status).toBe(503);
    expect((r.payload as unknown as { message: string }).message).toBe("soul_emotion_trace_failed");
  });
});
