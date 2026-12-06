/**
 * P2 她自己的生活维护（agent-life-maintenance）：假 store + 假 LLM 的模块级测试。
 *
 * 守六条：
 *  1. 只认她自己说过的话：evidence 必须逐字出现在她那段原话里，否则丢（这是唯一防编造手段）；
 *  2. 只吃生活类事件：工作类一律不进 prompt；
 *  3. 形状闸：statement 超 40 字、field 不在三栏、空 statement 一律拒收；
 *  4. 同句多证据合并成一条，confidence 随证据数升（封顶 0.9）；
 *  5. 每栏超 3 条 active 时按 confidence 低→高退休，不删行；
 *  6. 缺 store 写面 / 缺 LLM / 无生活事件时只记账不抛，绝不伪造生活事实。
 *
 * 另钉一条跨文件不变量：soulAgentLifeIdOf 与 store 侧 soulAgentLifeIdFor 必须同算法
 * （两处各写一份，改了一处忘了另一处的后果是「同一句话在库里落两行」）。
 */
import { describe, expect, it } from "vitest";

import type { SoulAgentLifeInsert, SoulAgentLifeRow } from "../../store/soul-event-types.js";
import { soulAgentLifeIdFor } from "../../store/soul-agent-life-store.js";
import type { SoulEpisode } from "../types.js";
import {
  AGENT_LIFE_DOINGS_SOURCE_KINDS,
  AGENT_LIFE_SOURCE_KINDS,
  MAX_ACTIVE_PER_FIELD,
  parseAgentLifeOutput,
  runAgentLifeMaintenance,
  soulAgentLifeIdOf,
  type AgentLifeStorePort,
} from "../agent-life-maintenance.js";

const NOW = "2026-11-24T12:00:00.000Z";
const TENANT = { teamId: "t1", userId: "u1", agentId: "a1" };

function ep(partial: Partial<SoulEpisode> & { episodeId: string }): SoulEpisode {
  return {
    at: NOW,
    day: "2026-11-24",
    kind: "daily",
    title: "日常：聊到吃的",
    object: "",
    participants: ["何晨", "assistant"],
    userStance: "今天想吃点什么好呢",
    agentStance: "",
    agentStanceFull: "",
    cost: "",
    outcome: "",
    outcomeFull: "",
    valence: 0,
    arousal: 0.3,
    intensity: 0.4,
    evidenceIds: ["m1"],
    sessionId: "s1",
    quote: null,
    affectSource: "lexicon",
    ...partial,
  };
}

interface Harness {
  port: AgentLifeStorePort;
  written: SoulAgentLifeInsert[];
  retired: string[];
}

function harness(opts?: { withStore?: boolean; rows?: SoulAgentLifeRow[] }): Harness {
  const written: SoulAgentLifeInsert[] = [];
  const retired: string[] = [];
  const stored: SoulAgentLifeRow[] = [...(opts?.rows ?? [])];
  const port: AgentLifeStorePort =
    opts?.withStore === false
      ? {}
      : {
          upsertSoulAgentLife: (_tenant, insert) => {
            written.push(insert);
            const row: SoulAgentLifeRow = {
              life_id: insert.life_id,
              team_id: "t1",
              user_id: "u1",
              agent_id: "a1",
              field: insert.field,
              statement: insert.statement,
              confidence: insert.confidence ?? 0.5,
              evidence_event_ids_json: insert.evidence_event_ids_json ?? "[]",
              status: insert.status ?? "active",
              created_at: insert.created_at ?? NOW,
              updated_at: insert.updated_at ?? NOW,
            };
            const at = stored.findIndex((r) => r.life_id === row.life_id);
            if (at >= 0) stored[at] = row;
            else stored.push(row);
            return row;
          },
          listSoulAgentLife: (_tenant, o) =>
            stored
              .filter((r) => (o?.status ? r.status === o.status : true))
              .slice()
              .sort((a, b) => b.confidence - a.confidence),
          retireSoulAgentLife: (_tenant, lifeId) => {
            retired.push(lifeId);
            return true;
          },
        };
  return { port, written, retired };
}

function llmReturning(raw: string) {
  return { run: async () => raw };
}

describe("P2 她自己的生活：解析与证据闸", () => {
  it("evidence 是她的原话片段 → 收下，并记下证据事件", () => {
    const episodes = [
      ep({ episodeId: "ep-1", agentStanceFull: "白米饭配个热汤就很治愈了，我投这个" }),
    ];
    const out = parseAgentLifeOutput(
      JSON.stringify({
        items: [
          { field: "likes", statement: "白米饭配热汤", evidence: "白米饭配个热汤就很治愈了", episodeId: "ep-1" },
        ],
      }),
      episodes,
    );
    expect(out.rejectedNoEvidence).toBe(0);
    expect(out.candidates).toHaveLength(1);
    expect(out.candidates[0]).toMatchObject({ field: "likes", statement: "白米饭配热汤", evidenceEventIds: ["ep-1"] });
  });

  it("evidence 在他说的那段里、不在她说的那段里 → 丢掉（这是唯一防编造手段）", () => {
    const episodes = [
      ep({ episodeId: "ep-1", userStance: "我最喜欢吃白米饭", agentStanceFull: "那我记下了" }),
    ];
    const out = parseAgentLifeOutput(
      JSON.stringify({
        items: [{ field: "likes", statement: "白米饭", evidence: "我最喜欢吃白米饭", episodeId: "ep-1" }],
      }),
      episodes,
    );
    // 「他在说自己」，不是「她在说自己」——不能把用户的偏好写成她的。
    expect(out.candidates).toHaveLength(0);
    expect(out.rejectedNoEvidence).toBe(1);
  });

  it("evidence 是模型自己编的（原文里找不到）→ 丢掉", () => {
    const episodes = [ep({ episodeId: "ep-1", agentStanceFull: "白米饭配个热汤就很治愈了" })];
    const out = parseAgentLifeOutput(
      JSON.stringify({
        items: [{ field: "likes", statement: "爱喝冰美式", evidence: "我最爱喝冰美式", episodeId: "ep-1" }],
      }),
      episodes,
    );
    expect(out.candidates).toHaveLength(0);
    expect(out.rejectedNoEvidence).toBe(1);
  });

  it("statement 超 40 字 / field 不在三栏 / 空 statement → 记 rejectedShape，不收", () => {
    const episodes = [ep({ episodeId: "ep-1", agentStanceFull: "白米饭配个热汤就很治愈了" })];
    const out = parseAgentLifeOutput(
      JSON.stringify({
        items: [
          { field: "likes", statement: "白".repeat(41), evidence: "白米饭配个热汤就很治愈了", episodeId: "ep-1" },
          { field: "hobbies", statement: "看剧", evidence: "白米饭配个热汤就很治愈了", episodeId: "ep-1" },
          { field: "likes", statement: "   ", evidence: "白米饭配个热汤就很治愈了", episodeId: "ep-1" },
        ],
      }),
      episodes,
    );
    expect(out.candidates).toHaveLength(0);
    expect(out.rejectedShape).toBe(3);
  });

  it("同句被多条事件支持时合并成一条，证据都记上", () => {
    const episodes = [
      ep({ episodeId: "ep-1", agentStanceFull: "白米饭配个热汤就很治愈了" }),
      ep({ episodeId: "ep-2", agentStanceFull: "还是白米饭配个热汤最稳" }),
    ];
    const out = parseAgentLifeOutput(
      JSON.stringify({
        items: [
          { field: "likes", statement: "白米饭配热汤", evidence: "白米饭配个热汤就很治愈了", episodeId: "ep-1" },
          { field: "likes", statement: "白米饭配热汤。", evidence: "白米饭配个热汤最稳", episodeId: "ep-2" },
        ],
      }),
      episodes,
    );
    // 句末标点被规范化掉 ⇒ 同一句，证据两条。
    expect(out.candidates).toHaveLength(1);
    expect(out.candidates[0].evidenceEventIds.sort()).toEqual(["ep-1", "ep-2"]);
  });

  it("模型给了 Markdown 代码块也照样解析", () => {
    const episodes = [ep({ episodeId: "ep-1", agentStanceFull: "白米饭配个热汤就很治愈了" })];
    const out = parseAgentLifeOutput(
      "好的，结果如下：\n\n```json\n" +
        JSON.stringify({ items: [{ field: "likes", statement: "白米饭配热汤", evidence: "白米饭配个热汤就很治愈了", episodeId: "ep-1" }] }) +
        "\n```\n\n以上。",
      episodes,
    );
    expect(out.candidates).toHaveLength(1);
  });
});

describe("P2 她自己的生活：维护主流程", () => {
  it("正常一轮：写库 + 证据计数 + 返回 written", async () => {
    const h = harness();
    const episodes = [
      ep({ episodeId: "ep-1", kind: "daily", agentStanceFull: "白米饭配个热汤就很治愈了，我投这个" }),
    ];
    const result = await runAgentLifeMaintenance({
      store: h.port,
      tenant: TENANT,
      episodes,
      now: NOW,
      llm: llmReturning(
        JSON.stringify({
          items: [{ field: "likes", statement: "白米饭配热汤", evidence: "白米饭配个热汤就很治愈了", episodeId: "ep-1" }],
        }),
      ),
    });
    expect(result).toMatchObject({ scanned: 1, prompted: 1, items: 1, written: 1, rejectedNoEvidence: 0, retired: 0 });
    expect(h.written[0].statement).toBe("白米饭配热汤");
    expect(h.written[0].status).toBe("active");
    expect(h.written[0].updated_at).toBe(NOW);
  });

  it("工作类事件只喂 doings：口味四类仍然是生活四类", async () => {
    let promptText = "";
    const h = harness();
    const episodes = [
      ep({ episodeId: "ep-work", kind: "work", agentStanceFull: "我这就去改代码" }),
      ep({ episodeId: "ep-life", kind: "preference", agentStanceFull: "白米饭配个热汤就很治愈了" }),
    ];
    await runAgentLifeMaintenance({
      store: h.port,
      tenant: TENANT,
      episodes,
      now: NOW,
      llm: {
        run: async (p) => {
          promptText = p.prompt;
          return JSON.stringify({ items: [] });
        },
      },
    });
    // P6：doings（我这两天在弄什么）必须能看见 work 类事件，否则这一栏恒空。
    expect(promptText).toContain("白米饭配个热汤就很治愈了");
    expect(promptText).toContain("我这就去改代码");
    // 但口味的来源没有放宽：四类还是四类，放宽只发生在 doings 那一栏。
    expect([...AGENT_LIFE_SOURCE_KINDS].sort()).toEqual(["daily", "mood_shift", "preference", "tease"]);
    expect([...AGENT_LIFE_DOINGS_SOURCE_KINDS].sort()).toEqual(["daily", "mood_shift", "preference", "tease", "work"]);
  });

  it("doings 可以引 work 事件的 evidence，likes 引同一句就被逐字回查挡掉", async () => {
    const h = harness();
    const result = await runAgentLifeMaintenance({
      store: h.port,
      tenant: TENANT,
      episodes: [ep({ episodeId: "ep-work", kind: "work", agentStanceFull: "我这就去改代码" })],
      now: NOW,
      llm: llmReturning(
        JSON.stringify({
          items: [
            { field: "doings", statement: "在改代码", evidence: "我这就去改代码", episodeId: "ep-work" },
            { field: "likes", statement: "改代码", evidence: "我这就去改代码", episodeId: "ep-work" },
          ],
        }),
      ),
    });
    // 工作句子能说明她在忙什么，不能说明她喜欢什么：doings 收下，likes 被挡。
    expect(h.written).toHaveLength(1);
    expect(h.written[0].field).toBe("doings");
    expect(h.written[0].statement).toBe("在改代码");
    expect(result.rejectedNoEvidence).toBe(1);
  });

  it("每栏超过 3 条时按 confidence 低→高退休，不删行", async () => {
    const rows: SoulAgentLifeRow[] = [0, 1, 2, 3, 4].map((i) => ({
      life_id: "life-old-" + i,
      team_id: "t1",
      user_id: "u1",
      agent_id: "a1",
      field: "likes" as const,
      statement: "旧口味" + i,
      // 高→低：i 越大越低（读面按 confidence 高→低排，前 3 条留下）
      confidence: 0.9 - i * 0.1,
      evidence_event_ids_json: "[]",
      status: "active" as const,
      created_at: NOW,
      updated_at: NOW,
    }));
    const h = harness({ rows });
    const result = await runAgentLifeMaintenance({
      store: h.port,
      tenant: TENANT,
      episodes: [ep({ episodeId: "ep-1", agentStanceFull: "白米饭配个热汤就很治愈了" })],
      now: NOW,
      llm: llmReturning(JSON.stringify({ items: [] })),
    });
    // 5 条 active、上限 3 ⇒ 退休 2 条，并且退的是最低 confidence 的两条。
    expect(MAX_ACTIVE_PER_FIELD).toBe(3);
    expect(result.retired).toBe(2);
    // 读面按 confidence 高→低排，前 3 条（old-0/1/2）留下，后面两条按读面顺序退休。
    expect(h.retired).toEqual(["life-old-3", "life-old-4"]);
  });

  it("缺 store 写面 → skipped=no_store，不调模型、不抛", async () => {
    let called = false;
    const result = await runAgentLifeMaintenance({
      store: {},
      tenant: TENANT,
      episodes: [ep({ episodeId: "ep-1", agentStanceFull: "白米饭配个热汤就很治愈了" })],
      now: NOW,
      llm: {
        run: async () => {
          called = true;
          return "{}";
        },
      },
    });
    expect(result.skipped).toBe("no_store");
    expect(called).toBe(false);
    expect(result.written).toBe(0);
  });

  it("缺 LLM → skipped=no_llm，不伪造生活事实", async () => {
    const h = harness();
    const result = await runAgentLifeMaintenance({
      store: h.port,
      tenant: TENANT,
      episodes: [ep({ episodeId: "ep-1", agentStanceFull: "白米饭配个热汤就很治愈了" })],
      now: NOW,
    });
    expect(result.skipped).toBe("no_llm");
    expect(h.written).toHaveLength(0);
  });

  it("只有工作类事件时也扫：doings 要它，但口味三栏抽不出东西", async () => {
    let called = false;
    const h = harness();
    const result = await runAgentLifeMaintenance({
      store: h.port,
      tenant: TENANT,
      episodes: [ep({ episodeId: "ep-work", kind: "work", agentStanceFull: "我这就去改代码" })],
      now: NOW,
      llm: {
        run: async () => {
          called = true;
          return JSON.stringify({ items: [] });
        },
      },
    });
    expect(called).toBe(true);
    expect(result.prompted).toBe(1);
    expect(result.written).toBe(0);
  });

  it("既无生活类也无工作类 → skipped=no_episode，不调模型", async () => {
    let called = false;
    const h = harness();
    const result = await runAgentLifeMaintenance({
      store: h.port,
      tenant: TENANT,
      episodes: [ep({ episodeId: "ep-1", kind: "correction", agentStanceFull: "我这就去改代码" })],
      now: NOW,
      llm: {
        run: async () => {
          called = true;
          return "{}";
        },
      },
    });
    expect(result.skipped).toBe("no_episode");
    expect(called).toBe(false);
  });

  it("模型报错只 warn 不抛：生活事实是派生视图，下一 tick 会重算", async () => {
    const warnings: string[] = [];
    const h = harness();
    const result = await runAgentLifeMaintenance({
      store: h.port,
      tenant: TENANT,
      episodes: [ep({ episodeId: "ep-1", agentStanceFull: "白米饭配个热汤就很治愈了" })],
      now: NOW,
      llm: {
        run: async () => {
          throw new Error("timeout");
        },
      },
      logger: { warn: (m) => warnings.push(m) },
    });
    expect(result.written).toBe(0);
    expect(result.skipped).toContain("llm: timeout");
    expect(warnings.join("\n")).toContain("llm failed");
  });

  it("模型返回非法 JSON → 记 rejectedShape，不写库也不抛", async () => {
    const h = harness();
    const result = await runAgentLifeMaintenance({
      store: h.port,
      tenant: TENANT,
      episodes: [ep({ episodeId: "ep-1", agentStanceFull: "白米饭配个热汤就很治愈了" })],
      now: NOW,
      llm: llmReturning("抱歉，我无法判断。"),
    });
    expect(result.rejectedShape).toBe(1);
    expect(h.written).toHaveLength(0);
  });
});

describe("P6 她自己的生活：同栏语义去重", () => {
  function row(field: string, statement: string, confidence: number, createdAt: string): SoulAgentLifeRow {
    return {
      life_id: soulAgentLifeIdOf(field as "likes", statement),
      team_id: "t1",
      user_id: "u1",
      agent_id: "a1",
      field: field as "likes",
      statement,
      confidence,
      evidence_event_ids_json: JSON.stringify(["ep-1"]),
      status: "active",
      created_at: createdAt,
      updated_at: createdAt,
    };
  }

  const noItems = { run: async () => JSON.stringify({ items: [] }) };
  const oneEp = [ep({ episodeId: "ep-1", agentStanceFull: "白米饭配个热汤就很治愈了" })];

  it("同一栏里说的是同一件事 → 留一条，另一条退休，记 deduped", async () => {
    const a = row("likes", "白米饭配热汤，很治愈", 0.6, "2026-11-20T00:00:00.000Z");
    const b = row("likes", "白米饭配个热汤就很治愈", 0.5, "2026-11-21T00:00:00.000Z");
    const h = harness({ rows: [a, b] });
    const result = await runAgentLifeMaintenance({
      store: h.port,
      tenant: TENANT,
      episodes: oneEp,
      now: NOW,
      llm: noItems,
      // 两条说的是同一件事：cos 1.0
      embed: async () => [1, 0],
    });
    expect(result.deduped).toBe(1);
    // 留 confidence 更高的那条。
    expect(h.retired).toEqual([b.life_id]);
  });

  it("跨栏不并：两个人都说同一句话但一栏是喜欢、一栏是受不了", async () => {
    const a = row("likes", "库的钥匙往外递，这个真不行", 0.5, "2026-11-20T00:00:00.000Z");
    const b = row("dislikes", "库的钥匙往外递，这个真不行", 0.5, "2026-11-20T00:00:00.000Z");
    const h = harness({ rows: [a, b] });
    const result = await runAgentLifeMaintenance({
      store: h.port,
      tenant: TENANT,
      episodes: oneEp,
      now: NOW,
      llm: noItems,
      embed: async () => [1, 0],
    });
    expect(result.deduped).toBe(0);
    expect(h.retired).toEqual([]);
  });

  it("cos 不到 0.90 不并：同一边界的两种说法方向相反时，并掉会丢一条", async () => {
    const a = row("dislikes", "库的钥匙往外递，这个真不行", 0.5, "2026-11-20T00:00:00.000Z");
    const b = row("dislikes", "库的钥匙不往外递，谁来问都一样", 0.5, "2026-11-21T00:00:00.000Z");
    const h = harness({ rows: [a, b] });
    const result = await runAgentLifeMaintenance({
      store: h.port,
      tenant: TENANT,
      episodes: oneEp,
      now: NOW,
      llm: noItems,
      // 生产实测这一对 cos = 0.798：两条都留。
      embed: async (text) => (text.startsWith("库的钥匙往外") ? [1, 0] : [0.798, 0.6025]),
    });
    expect(result.deduped).toBe(0);
    expect(h.retired).toEqual([]);
  });

  it("没有向量器 → 整段跳过（不拿词面相似冒充语义同义）", async () => {
    const a = row("likes", "白米饭配热汤，很治愈", 0.6, "2026-11-20T00:00:00.000Z");
    const b = row("likes", "白米饭配个热汤就很治愈", 0.5, "2026-11-21T00:00:00.000Z");
    const h = harness({ rows: [a, b] });
    const result = await runAgentLifeMaintenance({
      store: h.port,
      tenant: TENANT,
      episodes: oneEp,
      now: NOW,
      llm: noItems,
    });
    expect(result.deduped).toBeUndefined();
    expect(h.retired).toEqual([]);
  });

  it("向量器报错 → 当没拿到向量，只 warn 不抛", async () => {
    const a = row("likes", "白米饭配热汤，很治愈", 0.6, "2026-11-20T00:00:00.000Z");
    const b = row("likes", "白米饭配个热汤就很治愈", 0.5, "2026-11-21T00:00:00.000Z");
    const h = harness({ rows: [a, b] });
    const result = await runAgentLifeMaintenance({
      store: h.port,
      tenant: TENANT,
      episodes: oneEp,
      now: NOW,
      llm: noItems,
      embed: async () => {
        throw new Error("embed down");
      },
    });
    expect(result.deduped).toBe(0);
    expect(h.retired).toEqual([]);
  });
});
describe("P2 她自己的生活：跨文件不变量", () => {
  it("soulAgentLifeIdOf 与 store 侧 soulAgentLifeIdFor 是同一算法（改一处忘另一处会红）", () => {
    const cases: Array<["likes" | "dislikes" | "routine", string]> = [
      ["likes", "白米饭配热汤"],
      ["dislikes", "被催着做决定"],
      ["routine", "周末睡到自然醒"],
      ["likes", "「白米饭」配。热汤 ！"],
    ];
    for (const [field, statement] of cases) {
      expect(soulAgentLifeIdOf(field, statement)).toBe(soulAgentLifeIdFor(field, statement));
    }
  });
});
