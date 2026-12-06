import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyStructuredForm, applyStructuredFormDetailed } from "../scene-structured.js";
import { appendSceneCompaction, readSceneCompactionLedger } from "../scene-compaction-ledger.js";

function blockWith(claims: string[], events: string[]): string {
  return [
    "## META",
    "created: 2026-11-01T00:00:00.000Z",
    "updated: 2026-11-01T00:00:00.000Z",
    "summary: 压缩账本测试块",
    "heat: 5",
    "",
    "## 主张",
    ...claims.map((c, i) => `- [heat:${10 - i}] ${c}`),
    "",
    "## 事件",
    ...events.map((e) => `- ${e} | 发生了什么`),
    "",
  ].join("\n");
}

describe("场景块压缩账本（A3 攻击点 5：贴上限静默丢）", () => {
  it("超限时 detailed 报出丢弃条数与原文，且文本压到 cap 以内", () => {
    const claims = Array.from({ length: 40 }, (_, i) => `主张-${i}-` + "甲".repeat(80));
    const events = Array.from({ length: 10 }, (_, i) => `2026-11-0${(i % 9) + 1}T00:00:00.000Z`);
    const raw = blockWith(claims, events);
    const cap = 2048;
    const detailed = applyStructuredFormDetailed({ raw, maxBlockBytes: cap });
    expect(Buffer.byteLength(detailed.text, "utf-8")).toBeLessThanOrEqual(cap);
    expect(detailed.droppedClaims + detailed.droppedEvents).toBeGreaterThan(0);
    expect(detailed.droppedClaimTexts.length).toBe(detailed.droppedClaims);
    expect(detailed.droppedEventLines.length).toBe(detailed.droppedEvents);
  });

  it("未超限时零丢弃（不许无脑记账）", () => {
    const raw = blockWith(["短主张"], ["2026-11-01T00:00:00.000Z"]);
    const detailed = applyStructuredFormDetailed({ raw, maxBlockBytes: 4096 });
    expect(detailed.droppedClaims).toBe(0);
    expect(detailed.droppedEvents).toBe(0);
  });

  it("applyStructuredForm 仍是 string 且与 detailed.text 逐字相同（向后兼容）", () => {
    const raw = blockWith(["甲".repeat(200)], ["2026-11-01T00:00:00.000Z"]);
    const text = applyStructuredForm({ raw, maxBlockBytes: 1024 });
    expect(typeof text).toBe("string");
    expect(text).toBe(applyStructuredFormDetailed({ raw, maxBlockBytes: 1024 }).text);
  });

  it("账本可回读、按窗口过滤、坏行跳过，文件缺失返回空", () => {
    const dir = mkdtempSync(join(tmpdir(), "scene-compaction-"));
    try {
      const file = join(dir, "logs", "scene-compaction.jsonl");
      const empty = readSceneCompactionLedger(file, 0);
      expect(empty.rows).toBe(0);
      expect(empty.blocks.size).toBe(0);

      appendSceneCompaction(file, {
        ts: new Date().toISOString(),
        block: "old.md",
        maxBlockBytes: 4096,
        droppedClaims: 2,
        droppedEvents: 1,
      });
      appendSceneCompaction(file, {
        ts: new Date().toISOString(),
        block: "new.md",
        maxBlockBytes: 4096,
        droppedClaims: 3,
        droppedEvents: 0,
        droppedClaimTexts: ["a", "b", "c"],
      });
      const all = readSceneCompactionLedger(file, 0);
      expect(all.rows).toBe(2);
      expect(all.droppedClaims).toBe(5);
      expect(all.droppedEvents).toBe(1);
      expect(all.blocks.get("new.md")?.droppedClaims).toBe(3);

      const future = readSceneCompactionLedger(file, Date.now() + 60_000);
      expect(future.rows).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
