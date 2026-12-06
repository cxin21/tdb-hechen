/**
 * 判据6「回复体现」在 stats 上的接线：ok 三态 + 三种降级各自归因。
 * 关键是 skipped 必须带 reason —— 少了它，「没数据」会被读成「0 命中」，
 * 报告就会把缺采集写成不合格，或者把不合格洗成缺采集。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ServerResponse } from "node:http";
import { SOUL_INJECTION_STATS_PATH, handleSoulInjectionStatsRoute } from "../soul-injection-stats-endpoint.js";
import { appendCardRender } from "../../core/soul/card-render-ledger.js";

const res = {} as ServerResponse;
const NOW = new Date("2026-11-20T12:00:00.000Z");
const ENABLED = { enabled: true, rotationSizeMB: 5, maxFiles: 5 };
const dirs: string[] = [];

function tmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "soul-stats-embodiment-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const H1 = "c".repeat(64);

function ledgerWith(dir: string, signatures?: string[]): string {
  const file = path.join(dir, "soul-card-renders.jsonl");
  appendCardRender(file, {
    ts: new Date(NOW.getTime() - 30 * 60_000).toISOString(),
    version: 1235,
    textHash: H1,
    chars: 1579,
    teamId: "t1",
    userId: "u1",
    agentId: "a1",
    ...(signatures === undefined ? {} : { signatures }),
  });
  return file;
}

const ROWS = [
  { record_id: "r1", session_key: "s1", message_text: "改完我先跑一遍，你说一声我就动。", timestamp: NOW.getTime() - 10 * 60_000 },
  { record_id: "r2", session_key: "s1", message_text: "这句没有那些词。", timestamp: NOW.getTime() - 5 * 60_000 },
];

function fakeStore(rows: unknown[], capture?: { params?: unknown[] }) {
  return {
    getRawDb: () => ({
      prepare(sql: string) {
        expect(sql).toContain("role = 'assistant'");
        return {
          all(...params: unknown[]) {
            if (capture) capture.params = params;
            return rows;
          },
        };
      },
    }),
  };
}

function call(deps: Record<string, unknown>, journalDir = tmpDir()) {
  const sendJson = vi.fn();
  return handleSoulInjectionStatsRoute(
    new URL(`${SOUL_INJECTION_STATS_PATH}?team=t1&user=u1&agent=a1`, "http://localhost"),
    "GET",
    sendJson,
    res,
    { journalDir, journalOpts: ENABLED, now: () => NOW, ...deps },
  ).then(() => (sendJson.mock.calls[0]?.[2] as any)?.data);
}

describe("GET /v3/soul/injection/stats 的 embodiment（判据6 回复体现）", () => {
  it("ok：用账本词表扫 L0 助手回复，按租户绑参并给出命中率", async () => {
    const dir = tmpDir();
    const capture: { params?: unknown[] } = {};
    const body = await call(
      { cardRenderLogPath: ledgerWith(dir, ["说一声", "等你拍板"]), getStore: () => fakeStore(ROWS, capture) },
      tmpDir(),
    );
    expect(body.embodiment.status).toBe("ok");
    expect(body.embodiment.signatures).toBe(2);
    expect(body.embodiment.replies).toBe(2);
    expect(body.embodiment.withSignature).toBe(1);
    expect(body.embodiment.hitRate).toBe(0.5);
    expect(body.embodiment.bySignature).toEqual({ 说一声: 1 });
    // 租户三元组必须作为绑定参数过去的，不是拼进 SQL（拼进去就是注入面）。
    expect(capture.params).toEqual([NOW.getTime() - 24 * 3_600_000, NOW.getTime(), "t1", "u1", "a1"]);
  });

  it("没接 store → skipped(no_store)，不当 0 命中", async () => {
    const dir = tmpDir();
    const body = await call({ cardRenderLogPath: ledgerWith(dir, ["说一声"]) }, tmpDir());
    expect(body.embodiment).toEqual({ status: "skipped", reason: "no_store" });
  });

  it("账本没有签名词表（旧版本或渲染时没抽）→ skipped(no_signatures)", async () => {
    const dir = tmpDir();
    const body = await call({ cardRenderLogPath: ledgerWith(dir), getStore: () => fakeStore(ROWS) }, tmpDir());
    expect(body.embodiment).toEqual({ status: "skipped", reason: "no_signatures" });
  });

  it("store 没有 DB 句柄 → no_store；有句柄但探测抛错 → db_error；都不把 stats 打挂", async () => {
    const dir = tmpDir();
    const noRaw = await call({ cardRenderLogPath: ledgerWith(dir, ["说一声"]), getStore: () => ({}) }, tmpDir());
    expect(noRaw.embodiment).toEqual({ status: "skipped", reason: "no_store" });
    expect(noRaw.rows).toBe(0);

    const throwing = await call(
      {
        cardRenderLogPath: ledgerWith(dir, ["说一声"]),
        getStore: () => ({
          getRawDb: () => {
            throw new Error("database is locked");
          },
        }),
      },
      tmpDir(),
    );
    expect(throwing.embodiment).toEqual({ status: "skipped", reason: "db_error" });
  });

  it("journal 关掉时也带 embodiment 字段（no_ledger），响应形状不随开关变形", async () => {
    const sendJson = vi.fn();
    await handleSoulInjectionStatsRoute(
      new URL(`${SOUL_INJECTION_STATS_PATH}?team=t1&user=u1&agent=a1`, "http://localhost"),
      "GET",
      sendJson,
      res,
      { journalDir: tmpDir(), journalOpts: { enabled: false, rotationSizeMB: 5, maxFiles: 5 }, now: () => NOW },
    );
    const body = (sendJson.mock.calls[0]?.[2] as any)?.data;
    expect(body.note).toBe("journal_disabled");
    expect(body.embodiment).toEqual({ status: "skipped", reason: "no_ledger" });
  });
});
