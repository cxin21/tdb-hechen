/**
 * A3-复投缺陷(b)：`GET /v3/soul/scene-ledger` 的合同测试（临时目录 + 真账本文件，不连库）。
 *
 * 这条读面只解决一件事：L2 场景块的「丢了什么主张/事件」「标签长了什么」原本只有
 * append-only 写者没有读面（readSceneCompactionLedger / readTagGrowth 仅被 __tests__ 引用）。
 * 测试盯五个点——
 *  1. 路径/方法不对一律交回 dispatch（handled=false）；
 *  2. hours 非法 → 400 bad_hours，不静默回落到缺省；
 *  3. 账本不存在 → 200 且 `present:false`，**不拿 0 冒充「没有丢」**；
 *  4. 窗口过滤真生效，blocks 按 droppedClaims 降序；
 *  5. tags 净增长按「窗口内最早 vs 最晚快照」算，不是全期基线。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServerResponse } from "node:http";
import { handleSoulSceneLedgerRoute, sceneLedgerDirOf } from "../soul-scene-ledger-endpoint.js";
import { appendSceneCompaction } from "../../core/scene/scene-compaction-ledger.js";
import { appendTagSnapshot } from "../../core/scene/scene-tag-ledger.js";

const res = {} as ServerResponse;
const NOW = Date.parse("2026-11-20T12:00:00.000Z");

const dirs: string[] = [];
function makeDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "soul-scene-ledger-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function call(url: string, opts: { method?: string; dataDir?: string; now?: number } = {}) {
  const sendJson = vi.fn();
  const handled = await handleSoulSceneLedgerRoute(
    new URL(url, "http://localhost"),
    opts.method ?? "GET",
    sendJson,
    res,
    { dataDir: opts.dataDir ?? makeDataDir(), now: () => opts.now ?? NOW },
  );
  const [, status, payload] = (sendJson.mock.calls[0] ?? []) as [unknown, number, unknown];
  return { handled, status, payload: payload as { code: number; data: Record<string, any> } };
}

describe("GET /v3/soul/scene-ledger（A3-复投缺陷 b）", () => {
  it("只认 GET + 该路径，其余交回 dispatch", async () => {
    expect((await call("/v3/soul/scene-ledger", { method: "POST" })).handled).toBe(false);
    expect((await call("/v3/soul/other")).handled).toBe(false);
  });

  it("hours 非法 → 400 bad_hours（不静默回落）", async () => {
    for (const bad of ["0", "-1", "abc", "8761", "1e9"]) {
      const r = await call(`/v3/soul/scene-ledger?hours=${bad}`);
      expect(r.handled).toBe(true);
      expect(r.status).toBe(400);
      expect(JSON.stringify(r.payload)).toContain("bad_hours");
    }
  });

  it("账本不存在 → 200 且 present:false（0 不等于没丢）", async () => {
    const r = await call("/v3/soul/scene-ledger");
    expect(r.status).toBe(200);
    expect(r.payload.code).toBe(0);
    expect(r.payload.data.compaction).toMatchObject({
      present: false,
      rows: 0,
      droppedClaims: 0,
      droppedEvents: 0,
      blocks: [],
    });
    expect(r.payload.data.tags).toMatchObject({ present: false, rows: 0, net: 0 });
  });

  it("窗口过滤生效，blocks 按 droppedClaims 降序，present:true", async () => {
    const dataDir = makeDataDir();
    const tenant = { team: "t1", user: "u1", agent: "a1" };
    const logsDir = sceneLedgerDirOf(dataDir, { teamId: "t1", userId: "u1", agentId: "a1" });
    const file = join(logsDir, "scene-compaction.jsonl");
    mkdirSync(logsDir, { recursive: true });
    appendSceneCompaction(file, {
      ts: "2026-11-20T11:50:00.000Z",
      block: "minor.md",
      maxBlockBytes: 4096,
      droppedClaims: 1,
      droppedEvents: 0,
    });
    appendSceneCompaction(file, {
      ts: "2026-11-20T11:40:00.000Z",
      block: "heavy.md",
      maxBlockBytes: 4096,
      droppedClaims: 3,
      droppedEvents: 2,
    });
    // 窗口外（24h 之前）：不得计入
    appendSceneCompaction(file, {
      ts: "2026-11-18T00:00:00.000Z",
      block: "old.md",
      maxBlockBytes: 4096,
      droppedClaims: 99,
      droppedEvents: 99,
    });

    const r = await call(`/v3/soul/scene-ledger?team=${tenant.team}&user=${tenant.user}&agent=${tenant.agent}&hours=24`, { dataDir });
    expect(r.status).toBe(200);
    const c = r.payload.data.compaction;
    expect(c.present).toBe(true);
    expect(c.rows).toBe(2);
    expect(c.droppedClaims).toBe(4);
    expect(c.droppedEvents).toBe(2);
    expect(c.blocks.map((b: any) => b.block)).toEqual(["heavy.md", "minor.md"]);
    expect(c.blocks[0]).toMatchObject({ block: "heavy.md", rows: 1, droppedClaims: 3, droppedEvents: 2 });
  });

  it("tags 净增长按窗口内最早 vs 最晚快照算", async () => {
    const dataDir = makeDataDir();
    const logsDir = sceneLedgerDirOf(dataDir, { teamId: "t2", userId: "u2", agentId: "a2" });
    const file = join(logsDir, "scene-tag-ledger.jsonl");
    mkdirSync(logsDir, { recursive: true });
    const block = "MemoryCore-总账.md";
    appendTagSnapshot(file, { ts: "2026-11-20T11:00:00.000Z", block, keywords: ["旧标签", "共用"] });
    appendTagSnapshot(file, { ts: "2026-11-20T11:30:00.000Z", block, keywords: ["共用", "新标签"] });

    const r = await call("/v3/soul/scene-ledger?team=t2&user=u2&agent=a2&hours=24", { dataDir });
    expect(r.status).toBe(200);
    const t = r.payload.data.tags;
    expect(t.present).toBe(true);
    expect(t.rows).toBe(2);
    expect(t.blocks).toBe(1);
    expect(t.added).toEqual(["新标签"]);
    expect(t.removed).toEqual(["旧标签"]);
    expect(t.net).toBe(0);
    expect(t.firstKeywords.sort()).toEqual(["共用", "旧标签"].sort());
    expect(t.lastKeywords.sort()).toEqual(["共用", "新标签"].sort());
  });

  it("scope 与 L2 写者同源：按 profiles/<encodeURIComponent(scope)> 找目录", () => {
    expect(sceneLedgerDirOf("/data", { teamId: "t:x", userId: "u", agentId: "a" })).toBe(
      join("/data", "profiles", encodeURIComponent("team:t:x|user:u|agent:a"), "logs"),
    );
  });
});
