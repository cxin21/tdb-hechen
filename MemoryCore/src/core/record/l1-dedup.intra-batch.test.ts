import { describe, it, expect } from "vitest";
import { batchDedup, collapseIntraBatch, DEFAULT_INTRA_BATCH_SIM } from "./l1-dedup.js";
import type { IMemoryStore } from "../store/types.js";
import type { EmbeddingService } from "../store/embedding.js";
import type { LLMRunner } from "../types.js";
import type { DedupStats } from "./l1-dedup.js";
import { cosineSimilarity } from "../hooks/soul-anchor-scorer.js";

/**
 * r7a3 F1（2026-11-21）：同批近重复预筛。
 *
 * 病灶：候选召回在向量侧与 FTS 侧都主动排除本批 record_id（防自己跟自己比），
 * prompt 里又没有「新记忆之间互比」段 —— 同批两条近重复谁也看不到谁，于是双双落库、
 * 彼此零边。生产实测（4624 批）：同批 cos≥0.95 双活 5 组、≥0.90 9 组、≥0.82 21 组。
 *
 * 合同：
 *  - 同组只留「内容更长」的一条，其余 skip 且 target_ids 指向保留方；
 *  - 完全同内容 → 同 record_id，交给 writer 的 upsert，不在此处自判自；
 *  - 门槛边界含等号（cos === sim 视为近重复）；
 *  - 向量缺失 / 批内不足两条 → 空 Map（不做任何判定）；
 *  - 批内预筛失败 → fail-open：不影响既有判重路径，全部按原样 store；
 *  - 两条早退（无召回能力、无候选）也必须先过批内预筛，否则整批 store 的盲区照旧。
 */

/** 与 [1,0] 夹角为 acos(cos) 的单位向量（保证两两 cosine 就是给定值）。 */
const unit = (): Float32Array => new Float32Array([1, 0]);
const at = (cos: number): Float32Array => new Float32Array([cos, Math.sqrt(1 - cos * cos)]);

const mem = (record_id: string, text: string) => ({
  record_id,
  content: text,
  type: "episodic" as const,
  priority: 70,
  source_message_ids: [] as string[],
  metadata: {},
  scene_name: "测试情境",
});

function makeLlm() {
  const captured: Array<{ prompt?: string }> = [];
  const llmRunner = {
    run: async (p: { prompt?: string }) => {
      captured.push(p);
      return "[]";
    },
  } as unknown as LLMRunner;
  return { captured, llmRunner };
}

/** 无召回能力（无向量行、无 FTS）→ batchDedup 走第一条早退。 */
function deadStore(): IMemoryStore {
  return {
    countL1VectorRows: async () => 0,
    countL1: async () => 0,
    isFtsAvailable: () => false,
  } as unknown as IMemoryStore;
}

/** 有向量能力但召回零候选 → 走第二条早退（无候选全 store）。 */
function emptyRecallStore(): IMemoryStore {
  return {
    countL1VectorRows: async () => 10,
    countL1: async () => 10,
    isFtsAvailable: () => false,
    searchL1Vector: async () => [],
  } as unknown as IMemoryStore;
}

/** 按内容返回指定向量；缺省返回正交向量（互不相近）。 */
function vectorStoreFor(vectors: Record<string, Float32Array>): EmbeddingService {
  return {
    embedBatch: async (texts: string[]) => texts.map((t) => vectors[t] ?? new Float32Array([0, 1])),
  } as unknown as EmbeddingService;
}

describe("r7a3 F1 collapseIntraBatch（纯函数）", () => {
  it("两条近重复（cos≥门槛）→ 留内容更长的一条，短的 skip 且 target 指向保留方", () => {
    const memories = [mem("a", "先用 16px 对齐，再看间距"), mem("b", "先用 16px 对齐")];
    const out = collapseIntraBatch(memories, [unit(), at(0.97)]);
    expect([...out.keys()]).toEqual(["b"]);
    expect(out.get("b")).toEqual({ record_id: "b", action: "skip", target_ids: ["a"] });
  });

  it("链式三条两两相近 → 成一组，只留最长的一条", () => {
    const memories = [mem("a", "短"), mem("b", "中等长度的说法"), mem("c", "最长的那个说法，包含更多限定词")];
    const out = collapseIntraBatch(memories, [unit(), at(0.96), at(0.955)]);
    expect([...out.keys()].sort()).toEqual(["a", "b"]);
    expect(out.get("a")?.target_ids).toEqual(["c"]);
    expect(out.get("b")?.target_ids).toEqual(["c"]);
  });

  it("门槛边界含等号：cos === sim 判近重复；略高则不判", () => {
    const pair = [mem("a", "同一条结论的两种说法甲"), mem("b", "同一条结论的两种说法乙")];
    // Float32 存不下十进制的 0.95，构造出来的实际 cosine 与 0.95 有 1e-8 级差；
    // 边界要测的是「等号算近重复」这条语义，所以阈值取**实际算出来的那个 cosine**。
    const vecs = [unit(), at(0.99)];
    const c = cosineSimilarity(vecs[0], vecs[1]);
    expect(collapseIntraBatch(pair, vecs, c).size).toBe(1);
    expect(collapseIntraBatch(pair, vecs, c + 1e-6).size).toBe(0);
  });

  it("完全同内容同 record_id → 不判（交给 writer 的 upsert）", () => {
    const same = "一模一样的一句话";
    const out = collapseIntraBatch([mem("x", same), mem("x", same)], [unit(), at(0.999)]);
    expect(out.size).toBe(0);
  });

  it("向量缺失 / 批内不足两条 → 空 Map", () => {
    expect(collapseIntraBatch([mem("a", "甲"), mem("b", "乙")], undefined).size).toBe(0);
    expect(collapseIntraBatch([mem("a", "甲")], [unit()]).size).toBe(0);
    expect(collapseIntraBatch([mem("a", "甲"), mem("b", "乙")], [unit(), undefined]).size).toBe(0);
  });
});

describe("r7a3 F1 batchDedup 接线", () => {
  it("无召回能力（第一条早退）也必须先过批内预筛：近重复不再双双落库", async () => {
    const { llmRunner } = makeLlm();
    const stats: DedupStats = { llmCalls: 0, prefiltered: 0 };
    const decisions = await batchDedup({
      memories: [mem("a", "先用 16px 对齐，再看间距"), mem("b", "先用 16px 对齐")],
      vectorStore: deadStore(),
      embeddingService: vectorStoreFor({ "先用 16px 对齐，再看间距": unit(), "先用 16px 对齐": at(0.98) }),
      llmRunner,
      stats,
    });
    expect(stats.intraBatch).toBe(1);
    expect(decisions.map((d) => [d.record_id, d.action])).toEqual([
      ["a", "store"],
      ["b", "skip"],
    ]);
    expect(decisions[1].target_ids).toEqual(["a"]);
  });

  it("零候选（第二条早退）同样生效，且 skip 保留在决策数组里不乱序", async () => {
    const { llmRunner } = makeLlm();
    const stats: DedupStats = { llmCalls: 0, prefiltered: 0 };
    const decisions = await batchDedup({
      memories: [mem("a", "短"), mem("b", "短的说法里更完整的那个"), mem("c", "完全无关的另一件事")],
      vectorStore: emptyRecallStore(),
      embeddingService: vectorStoreFor({ "短": at(0.99), "短的说法里更完整的那个": unit(), "完全无关的另一件事": new Float32Array([0, 1]) }),
      llmRunner,
      stats,
    });
    expect(decisions.map((d) => d.record_id)).toEqual(["a", "b", "c"]);
    expect(decisions.map((d) => d.action)).toEqual(["skip", "store", "store"]);
  });

  it("embedding 抛错 → fail-open：不抛、全部 store、intraBatch=0", async () => {
    const { llmRunner } = makeLlm();
    const stats: DedupStats = { llmCalls: 0, prefiltered: 0 };
    const decisions = await batchDedup({
      memories: [mem("a", "甲"), mem("b", "乙")],
      vectorStore: deadStore(),
      embeddingService: { embedBatch: async () => { throw new Error("embedding 503"); } } as unknown as EmbeddingService,
      llmRunner,
      stats,
    });
    expect(stats.intraBatch).toBe(0);
    expect(decisions.map((d) => d.action)).toEqual(["store", "store"]);
  });

  it("总开关显式 false → 退回旧行为（近重复双双 store，intraBatch=0）", async () => {
    const { llmRunner } = makeLlm();
    const stats: DedupStats = { llmCalls: 0, prefiltered: 0 };
    const decisions = await batchDedup({
      memories: [mem("a", "先用 16px 对齐，再看间距"), mem("b", "先用 16px 对齐")],
      vectorStore: deadStore(),
      embeddingService: vectorStoreFor({ "先用 16px 对齐，再看间距": unit(), "先用 16px 对齐": at(0.99) }),
      llmRunner,
      intraBatch: false,
      stats,
    });
    expect(stats.intraBatch).toBe(0);
    expect(decisions.map((d) => d.action)).toEqual(["store", "store"]);
  });

  it("不配置 intraBatchMinCos 时用缺省 0.95（0.94 的近重复仍放行给既有路径）", async () => {
    const { llmRunner } = makeLlm();
    const stats: DedupStats = { llmCalls: 0, prefiltered: 0 };
    const decisions = await batchDedup({
      memories: [mem("a", "甲的说法更完整一些"), mem("b", "乙")],
      vectorStore: deadStore(),
      embeddingService: vectorStoreFor({ "甲的说法更完整一些": unit(), "乙": at(0.94) }),
      llmRunner,
      stats,
    });
    expect(stats.intraBatch).toBe(0);
    expect(decisions.map((d) => d.action)).toEqual(["store", "store"]);
  });
});
