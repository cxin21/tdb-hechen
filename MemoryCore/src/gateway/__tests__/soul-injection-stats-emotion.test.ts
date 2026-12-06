/**
 * ADR-0032 E9：/v3/soul/injection/stats 的 `emotion` 块（到账率，唯一 SLO）。
 *
 * 盯四件事：命中率算得对、账本缺实现时显式 skipped、total=0 时 hitRate 给 null、
 * 窗口起点（since）真的按 hours 传给了 Core 的账本——否则面板上的数会悄悄变成「全时间段」。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ServerResponse } from "node:http";
import { SOUL_INJECTION_STATS_PATH, handleSoulInjectionStatsRoute } from "../soul-injection-stats-endpoint.js";

const res = {} as ServerResponse;
const NOW = new Date("2026-12-07T01:00:00.000Z");
const ENABLED = { enabled: true, rotationSizeMB: 5, maxFiles: 5 };
const dirs: string[] = [];

function tmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stats-emotion-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

async function call(opts: { getStore?: () => unknown; hours?: number } = {}) {
  const sendJson = vi.fn();
  const url = `${SOUL_INJECTION_STATS_PATH}?team=t1&user=u1&agent=a1&hours=${opts.hours ?? 24}`;
  const handled = await handleSoulInjectionStatsRoute(new URL(url, "http://localhost"), "GET", sendJson, res, {
    journalDir: tmpDir(),
    journalOpts: ENABLED,
    now: () => NOW,
    ...(opts.getStore ? { getStore: opts.getStore } : {}),
  });
  const [, status, body] = sendJson.mock.calls[0] as [unknown, number, { data: Record<string, unknown> }];
  return { handled, status, data: body.data };
}

describe("stats.emotion：情绪自评到账率（ADR-0032 E9）", () => {
  it("ok：命中率按账本算，byMiss 原样透传", async () => {
    const seen: unknown[] = [];
    const r = await call({
      getStore: () => ({
        emotionTurnStats: (tenant: unknown, o: unknown) => {
          seen.push({ tenant, opts: o });
          return { total: 4, hits: 3, misses: 1, byMiss: { "llm-timeout": 1 } };
        },
      }),
    });
    expect(r.status).toBe(200);
    expect(r.data.emotion).toEqual({
      status: "ok",
      total: 4,
      hits: 3,
      misses: 1,
      hitRate: 0.75,
      byMiss: { "llm-timeout": 1 },
    });
    // 窗口起点要按 hours 往前推：不传 since 就会把「全时间段」当成 24 小时的读数。
    expect((seen[0] as { opts: { since: string } }).opts.since).toBe(
      new Date(NOW.getTime() - 24 * 3600_000).toISOString(),
    );
  });

  it("total=0 → hitRate 为 null：0/0 不是 0%，写 0 会把「没开始跑」画成「全挂」", async () => {
    const r = await call({ getStore: () => ({ emotionTurnStats: () => ({ total: 0, hits: 0, misses: 0, byMiss: {} }) }) });
    expect((r.data.emotion as Record<string, unknown>).hitRate).toBeNull();
  });

  it("账本缺实现 → skipped no_ledger（不冒充 0 命中）", async () => {
    const r = await call({ getStore: () => ({}) });
    expect(r.data.emotion).toEqual({ status: "skipped", reason: "no_ledger" });
  });

  it("宿主没给 store / store 为 null / 取 store 抛错 → skipped no_store", async () => {
    expect((await call()).data.emotion).toEqual({ status: "skipped", reason: "no_store" });
    expect((await call({ getStore: () => null })).data.emotion).toEqual({ status: "skipped", reason: "no_store" });
    expect(
      (
        await call({
          getStore: () => {
            throw new Error("core not ready");
          },
        })
      ).data.emotion,
    ).toEqual({ status: "skipped", reason: "no_store" });
  });

  it("账本读抛错 → skipped db_error；其余聚合照常 200", async () => {
    const r = await call({
      getStore: () => ({
        emotionTurnStats: () => {
          throw new Error("db locked");
        },
      }),
    });
    expect(r.status).toBe(200);
    expect(r.data.emotion).toEqual({ status: "skipped", reason: "db_error" });
  });
});
