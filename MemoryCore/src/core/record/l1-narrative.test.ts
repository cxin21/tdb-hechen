import { describe, it, expect, beforeEach, afterEach } from "vitest";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

import { parseExtractionResult, normalizeNarrative, MIN_NARRATIVE_CHARS, MAX_NARRATIVE_CHARS } from "./l1-extractor.js";
import { writeMemory } from "./l1-writer.js";
import type { ExtractedMemory, DedupDecision } from "./l1-writer.js";
import type { WritePolicy } from "./write-policy.js";
import { FACT_ROW_META } from "./fact-row.js";

/**
 * ADR-0034：情境叙事的三个面各锁一条——
 *  1. 确定性门（normalizeNarrative）：不足 40 字视为没写，超长截断不丢；
 *  2. 抽取解析：叙事随记忆下传到 metadata.narrative，缺了就**不写键**（不造空值）；
 *  3. 写侧：事实行 content = 叙事，metadata.fact_phrase 仍是原子索引（注入单位变、检索单位不变）。
 */

const LONG = "她把两小时的排障写成了一件完整的事：".repeat(60);

describe("normalizeNarrative（确定性门）", () => {
  it("空白折叠后达标 → 原样返回语义文本", () => {
    const raw = "  起因是她发现召回老是拼碎片，\n判断是不能只改模型，\t动作是改抽取 schema，结果是一段对话一条叙事。  ";
    const out = normalizeNarrative(raw);
    expect(out).not.toBeUndefined();
    expect(out).not.toContain("\n");
    expect(out).not.toContain("  ");
    expect(out?.startsWith("起因是她发现")).toBe(true);
  });

  it("不足 40 字 → undefined（宁缺毋滥，不补全）", () => {
    expect(normalizeNarrative("改了点东西")).toBeUndefined();
    expect(normalizeNarrative("a".repeat(MIN_NARRATIVE_CHARS - 1))).toBeUndefined();
    expect(normalizeNarrative("a".repeat(MIN_NARRATIVE_CHARS))).toHaveLength(MIN_NARRATIVE_CHARS);
  });

  it("非字符串 → undefined", () => {
    expect(normalizeNarrative(undefined)).toBeUndefined();
    expect(normalizeNarrative(123)).toBeUndefined();
    expect(normalizeNarrative({ text: "x" })).toBeUndefined();
  });

  it("超过 800 字 → 截到 800（截断，不丢弃）", () => {
    const out = normalizeNarrative(LONG);
    expect(out).toHaveLength(MAX_NARRATIVE_CHARS);
  });
});

const scene = (memories: object[], narrative?: unknown) =>
  JSON.stringify([ { scene_name: "测试情境", narrative, message_ids: ["m1"], memories } ]);

const oneMem = { content: "用户把召回单位从片段改成叙事", type: "episodic", priority: 70, metadata: {} };

describe("parseExtractionResult → metadata.narrative", () => {
  const NARRATIVE = "起因是召回老拼碎片，她判断问题出在抽取 schema 而不是模型，于是把注入单位改成一段叙事，结果同一次排障能被完整回答。";

  it("同情境每条记忆都带上同一段叙事", () => {
    const scenes = parseExtractionResult(scene([oneMem, oneMem], NARRATIVE), undefined, [], { promptMode: "chat" }).scenes;
    expect(scenes).toHaveLength(1);
    expect(scenes[0].memories).toHaveLength(2);
    for (const m of scenes[0].memories) {
      expect((m.metadata as Record<string, unknown>).narrative).toBe(NARRATIVE);
    }
  });

  it("叙事缺失或过短 → 不写 narrative 键（不造空值）", () => {
    const scenes = parseExtractionResult(scene([oneMem], "太短"), undefined, [], { promptMode: "chat" }).scenes;
    expect("narrative" in (scenes[0].memories[0].metadata as Record<string, unknown>)).toBe(false);
  });
});

const policy = (enabled = true): WritePolicy => ({
  factKey: { enabled: false, separator: " | ", maxFactChars: 240 },
  supersession: { enabled: true },
  factRows: { enabled },
});

const TRIPLES = {
  factTriples: [
    { subject: "用户", predicate: "召回单位", value: "叙事", cardinality: "single", phrase: "召回单位改成叙事" },
    { subject: "用户", predicate: "排障时长", value: "两小时", cardinality: "single", phrase: "排障花了两小时" },
  ],
};

const NARRATIVE_TEXT = "起因是召回老拼碎片，她判断问题出在抽取 schema 而不是模型，于是把注入单位改成一段叙事，结果同一次排障能被完整回答。";

const memory = (metadata: Record<string, unknown>): ExtractedMemory => ({
  content: "用户把召回单位改成叙事",
  type: "episodic",
  priority: 70,
  source_message_ids: [],
  metadata: metadata as never,
  scene_name: "ADR-0034",
});

const DECISION: DedupDecision = { record_id: "mem-n1", action: "store", target_ids: [] };

function fakeStore() {
  const upserted: Array<{ id: string; content: string; metadata?: Record<string, unknown> }> = [];
  const store = {
    queryL1Records: async () => [],
    upsertL1: async (record: { id: string; content: string; metadata?: Record<string, unknown> }) => {
      upserted.push({ id: record.id, content: record.content, metadata: record.metadata });
      return true;
    },
    archiveL1: async () => true,
    addLink: () => true,
    invalidateL1: async () => true,
    invalidateL1ByFactKey: async () => 1,
  };
  const embedding = { embed: async () => new Float32Array([1, 0, 0]), getDimensions: () => 3, isReady: () => true };
  return { store: store as never, embedding: embedding as never, upserted };
}

let baseDir: string;
beforeEach(() => { baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "adr0034-")); });
afterEach(() => { fs.rmSync(baseDir, { recursive: true, force: true }); });

describe("writeMemory → 事实行的注入文本", () => {
  it("有叙事：事实行 content = 叙事，fact_phrase 仍是原子断言（检索单位不变）", async () => {
    const { store, embedding, upserted } = fakeStore();
    await writeMemory({
      memory: memory({ ...TRIPLES, narrative: NARRATIVE_TEXT }),
      decision: DECISION,
      baseDir,
      sessionKey: "s::k",
      teamId: "t1",
      userId: "u1",
      agentId: "a1",
      vectorStore: store,
      embeddingService: embedding,
      writePolicy: policy(),
    });
    expect(upserted).toHaveLength(2);
    for (const row of upserted) {
      expect(row.content).toBe(NARRATIVE_TEXT);
      expect(row.metadata?.[FACT_ROW_META.factOf]).toBe("mem-n1");
    }
    expect(upserted.map((r) => r.metadata?.[FACT_ROW_META.factPhrase])).toEqual([
      "召回单位改成叙事",
      "排障花了两小时",
    ]);
  });

  it("无叙事：逐位回落旧的 record.content（零行为变化）", async () => {
    const { store, embedding, upserted } = fakeStore();
    await writeMemory({
      memory: memory({ ...TRIPLES }),
      decision: DECISION,
      baseDir,
      sessionKey: "s::k",
      teamId: "t1",
      userId: "u1",
      agentId: "a1",
      vectorStore: store,
      embeddingService: embedding,
      writePolicy: policy(),
    });
    expect(upserted.map((r) => r.content)).toEqual([
      "用户把召回单位改成叙事",
      "用户把召回单位改成叙事",
    ]);
  });
});
