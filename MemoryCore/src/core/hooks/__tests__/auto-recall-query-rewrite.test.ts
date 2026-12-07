/**
 * B3（W4）查询改写观测接线测试。
 *
 * 这一条测的不是改写算法（那在 recall/query-rewrite.test.ts），而是**接线**：
 * performLayeredRecall 真的把改写结果换成检索文本，并且把同一份观测同时写进
 * 返回值与 journal 行——两处若各算一份，生产上就会出现「journal 说有改写、
 * 端点返回值说没有」这种无法定界的观测面。
 *
 * 取的是无 LLM 的拼接口（runner undefined）：不 mock 被测函数内部，也不需要网络；
 * 只要 L0 里有本会话的前一轮原话，短句就会过改写门 → source=stitch。
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { performLayeredRecall } from "../auto-recall.js";
import type { IMemoryStore } from "../../store/types.js";
import type { EmbeddingService } from "../../store/embedding.js";
import type { MemoryTdaiConfig } from "../../../config.js";

const SESSION = "sess-rewrite-1";

/**
 * 最小 store：向量恒空、L0 里只有本会话的用户原话；FTS 腿把收到的 query **记下来**——
 * 这是本测试唯一的真实判据：改写有没有真的换成检索文本。
 * （只看 res.rewrite 是不够的：观测字段可以写对而检索照旧吃原文，那等于没改。）
 */
function storeWithL0(texts: string[]): { store: IMemoryStore; ftsQueries: string[] } {
  const ftsQueries: string[] = [];
  const store = {
    isFtsAvailable: () => true,
    getCapabilities: () => ({ nativeHybridSearch: false }),
    searchL1Fts: async (q: string) => {
      ftsQueries.push(q);
      return [];
    },
    searchL1Vector: async () => [],
    recentL0Messages: async () =>
      texts.map((t, i) => ({ role: "user", message_text: t, session_id: SESSION, seq: i })),
  } as unknown as IMemoryStore;
  return { store, ftsQueries };
}

function cfgOf(queryRewrite?: Record<string, unknown>): MemoryTdaiConfig {
  return {
    recall: {
      enabled: true,
      strategy: "hybrid",
      timeoutMs: 5000,
      maxResults: 5,
      scoreThreshold: 0.3,
      queryEmbeddingCacheTtlMs: 0,
      sessionReuseTtlMs: 0,
      ...(queryRewrite !== undefined ? { queryRewrite } : {}),
    },
    recallJournal: { enabled: true, rotationSizeMB: 5, maxFiles: 5 },
  } as unknown as MemoryTdaiConfig;
}

function readJournal(dir: string): Array<Record<string, unknown>> {
  const file = path.join(dir, "logs", "recall", "recall-journal-default-default.jsonl");
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

describe("B3 查询改写：检索文本与观测同源", () => {
  it("短句 + 有上文 → 返回值与 journal 都带 rewrite（source=stitch，无 LLM 也不阻断召回）", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "b3-rewrite-"));
    const { store, ftsQueries } = storeWithL0(["召回超时怎么调"]);
    try {
      const res = await performLayeredRecall({
        userText: "那这个呢",
        sessionKey: SESSION,
        cfg: cfgOf({ enabled: true, maxTurns: 3, timeoutMs: 200, ttlMs: 0, negativeTtlMs: 0, maxChars: 240, triggerMaxChars: 24 }),
        pluginDataDir: dir,
        vectorStore: store,
        embeddingService: { embed: async () => new Float32Array(4) } as unknown as EmbeddingService,
      });
      expect(res.rewrite).toEqual({ source: "stitch", rawChars: 4, queryChars: 12, turns: 1 });
      const lines = readJournal(dir);
      expect(lines.length).toBeGreaterThan(0);
      expect(lines[0].rewrite).toEqual(res.rewrite);
      // 原文仍进 journal 的 query 字段：观测面不能因为换了检索文本就把用户原话丢掉。
      expect(lines[0].query).toBe("那这个呢");
      // 真判据：检索腿收到的 query 里必须带上前一轮原话（= 改写生效），而不是只有本轮的 4 个字。
      expect(ftsQueries.length).toBeGreaterThan(0);
      // FTS 腿会把句子切成词元（实测形态：`"召回" OR "超时" OR ...`），所以按词元判存在，
      // 不按整串判——整串只有 sanitize 前的原文才成立。
      expect(ftsQueries.some((q) => q.includes("召回"))).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("开关关 → 不写 rewrite 字段（缺字段 = 没改写，不是旧条目）", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "b3-rewrite-off-"));
    try {
      const res = await performLayeredRecall({
        userText: "那这个呢",
        sessionKey: SESSION,
        cfg: cfgOf({ enabled: false }),
        pluginDataDir: dir,
        vectorStore: storeWithL0(["召回超时怎么调"]).store,
        embeddingService: { embed: async () => new Float32Array(4) } as unknown as EmbeddingService,
      });
      expect(res.rewrite).toBeUndefined();
      const lines = readJournal(dir);
      expect(lines[0].rewrite).toBeUndefined();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

