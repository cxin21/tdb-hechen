import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendTagSnapshot, readLatestKeywordsByBlock, readTagGrowth } from "../scene-tag-ledger.js";

describe("场景标签账本（判据4 标签净增长的可计量对象）", () => {
  it("文件缺失时为空，且不抛", () => {
    const dir = mkdtempSync(join(tmpdir(), "scene-tags-"));
    try {
      const file = join(dir, "logs", "scene-tag-ledger.jsonl");
      expect(readLatestKeywordsByBlock(file).size).toBe(0);
      const g = readTagGrowth(file, 0);
      expect(g.rows).toBe(0);
      expect(g.net).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("latest 取每块最后一条快照，growth 算出新增/消失/净增长", () => {
    const dir = mkdtempSync(join(tmpdir(), "scene-tags-"));
    try {
      const file = join(dir, "logs", "scene-tag-ledger.jsonl");
      const t0 = new Date(Date.now() - 60_000).toISOString();
      const t1 = new Date().toISOString();
      appendTagSnapshot(file, { ts: t0, block: "a.md", keywords: ["文库", "插件"] });
      appendTagSnapshot(file, { ts: t0, block: "b.md", keywords: ["审批"] });
      appendTagSnapshot(file, { ts: t1, block: "a.md", keywords: ["文库", "NCC", "探针"] });

      const latest = readLatestKeywordsByBlock(file);
      expect(latest.get("a.md")).toEqual(["文库", "NCC", "探针"]);
      expect(latest.get("b.md")).toEqual(["审批"]);

      const g = readTagGrowth(file, 0);
      expect(g.rows).toBe(3);
      expect(g.blocks).toBe(2);
      expect(g.firstKeywords.sort()).toEqual(["审批", "插件", "文库"].sort());
      expect(g.lastKeywords.sort()).toEqual(["NCC", "审批", "探针", "文库"].sort());
      expect(g.added.sort()).toEqual(["NCC", "探针"].sort());
      expect(g.removed).toEqual(["插件"]);
      expect(g.net).toBe(1); // 4 - 3
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("窗口过滤：早于 since 的快照不计入", () => {
    const dir = mkdtempSync(join(tmpdir(), "scene-tags-"));
    try {
      const file = join(dir, "logs", "scene-tag-ledger.jsonl");
      appendTagSnapshot(file, { ts: new Date(Date.now() - 3_600_000).toISOString(), block: "old.md", keywords: ["旧标签"] });
      appendTagSnapshot(file, { ts: new Date().toISOString(), block: "new.md", keywords: ["新标签"] });
      const g = readTagGrowth(file, Date.now() - 60_000);
      expect(g.rows).toBe(1);
      expect(g.lastKeywords).toEqual(["新标签"]);
      expect(g.firstKeywords).toEqual(["新标签"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
