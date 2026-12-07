import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  QUERY_REWRITE_DEFAULTS,
  buildRewritePrompt,
  parseRewrite,
  recentUserTurns,
  resetQueryRewriteCache,
  rewriteRecallQuery,
  shouldRewrite,
  stitchQuery,
  toRewriteObservation,
  type QueryRewriteRunner,
} from "./query-rewrite.js";

const cfg = { ...QUERY_REWRITE_DEFAULTS, ttlMs: 600_000, negativeTtlMs: 60_000 };

function runnerOf(text: string, calls?: { n: number }): QueryRewriteRunner {
  return {
    run: async () => {
      if (calls) calls.n += 1;
      return text;
    },
  };
}

const LONG_SELF_CONTAINED =
  "帮我看看 MemoryCore 里 auto-recall.ts 的召回超时到底卡在 embedding 还是精排，" +
  "顺便确认 l1Budget 降级是不是只在端点路生效。";

describe("shouldRewrite：门要窄", () => {
  it("长且自足的句子不改写", () => {
    expect(shouldRewrite(LONG_SELF_CONTAINED, ["上一轮说了点别的"], cfg)).toBe(false);
  });

  it("短句在有上下文时改写", () => {
    expect(shouldRewrite("那这个呢", ["召回超时怎么调"], cfg)).toBe(true);
    expect(shouldRewrite("为什么", ["召回超时怎么调"], cfg)).toBe(true);
  });

  it("中等长度但带指代标记时改写，超过标记窗口则不改", () => {
    const marked = "刚才那个召回超时的调参方案到底要不要改 l1Budget";
    expect(shouldRewrite(marked, ["召回超时怎么调"], cfg)).toBe(true);
    const tooLong =
      marked + "，另外再确认一下结论层候选是不是也吃同一份配置、同一个时钟锚点，以及降级路径上 fts 腿的召回深度有没有上限";
    expect(Array.from(tooLong).length).toBeGreaterThan(60);
    expect(shouldRewrite(tooLong, ["召回超时怎么调"], cfg)).toBe(false);
  });

  it("没有上下文 / 开关关 / 空句都不改写", () => {
    expect(shouldRewrite("那这个呢", [], cfg)).toBe(false);
    expect(shouldRewrite("那这个呢", ["上一轮"], { ...cfg, enabled: false })).toBe(false);
    expect(shouldRewrite("   ", ["上一轮"], cfg)).toBe(false);
  });
});

describe("stitchQuery：本地拼接是确定性兜底", () => {
  it("当前这句永远在最后，且不会被截断", () => {
    const out = stitchQuery("那这个呢", ["召回超时怎么调", "精排是不是也慢"], cfg);
    expect(out.endsWith("；那这个呢")).toBe(true);
    expect(out).toContain("召回超时怎么调");
    expect(out).toContain("精排是不是也慢");
  });

  it("没有上下文时原样返回", () => {
    expect(stitchQuery("那这个呢", [], cfg)).toBe("那这个呢");
  });

  it("超出 maxChars 时先丢最旧的轮次", () => {
    const turns = ["第一轮" + "甲".repeat(80), "第二轮" + "乙".repeat(80), "第三轮" + "丙".repeat(20)];
    const out = stitchQuery("这一轮的问题", turns, { ...cfg, maxChars: 120 });
    expect(out.endsWith("；这一轮的问题")).toBe(true);
    expect(out).not.toContain("第一轮");
    expect(Array.from(out).length).toBeLessThanOrEqual(120);
  });

  it("与原句相同的轮次先剔掉（L0 里本轮可能已落库）", () => {
    const out = stitchQuery("召回超时怎么调", ["召回超时怎么调"], cfg);
    expect(out).toBe("召回超时怎么调");
  });
});

describe("parseRewrite：模型输出不可信", () => {
  it("取第一个非空行并去掉前缀与包裹引号", () => {
    expect(parseRewrite("\n\n改写：「召回超时怎么调 l1Budget」\n解释：补了对象")).toBe("召回超时怎么调 l1Budget");
    expect(parseRewrite("  查询：那这个召回超时的预算  ")).toBe("那这个召回超时的预算");
  });

  it("空输出返回 undefined，超长按上限截断", () => {
    expect(parseRewrite("")).toBeUndefined();
    expect(parseRewrite("   \n  ")).toBeUndefined();
    expect(parseRewrite("字".repeat(300), 50)).toHaveLength(50);
  });
});

describe("buildRewritePrompt：只给原话，不给语料", () => {
  it("带上下文与当前句，且明确禁止作答", () => {
    const p = buildRewritePrompt("那这个呢", ["召回超时怎么调"], cfg);
    expect(p).toContain("不要回答问题");
    expect(p).toContain("- 召回超时怎么调");
    expect(p).toContain("这一句：那这个呢");
  });
});

describe("rewriteRecallQuery", () => {
  beforeEach(() => resetQueryRewriteCache());

  it("不需要改写时直接返回原文（不打 LLM）", async () => {
    const calls = { n: 0 };
    const out = await rewriteRecallQuery({
      text: LONG_SELF_CONTAINED,
      recentTurns: ["上一轮"],
      runner: runnerOf("不该被调用", calls),
      cfg,
    });
    expect(out).toEqual({ text: LONG_SELF_CONTAINED, source: "raw" });
    expect(calls.n).toBe(0);
  });

  it("LLM 返回可用改写时用改写句，并命中正缓存", async () => {
    const calls = { n: 0 };
    const out = await rewriteRecallQuery({
      text: "那这个呢",
      recentTurns: ["召回超时怎么调"],
      runner: runnerOf("召回超时怎么调 的预算怎么配", calls),
      cfg,
    });
    expect(out).toEqual({ text: "召回超时怎么调 的预算怎么配", source: "llm" });
    const again = await rewriteRecallQuery({
      text: "那这个呢",
      recentTurns: ["召回超时怎么调"],
      runner: runnerOf("不该被第二次调用", calls),
      cfg,
    });
    expect(again.source).toBe("cache");
    expect(again.text).toBe("召回超时怎么调 的预算怎么配");
    expect(calls.n).toBe(1);
  });

  it("超时先用本地拼接，迟到的结果照样落正缓存（下一轮同句即时命中）", async () => {
    const calls = { n: 0 };
    const slow: QueryRewriteRunner = {
      run: async () => {
        calls.n += 1;
        await new Promise((r) => setTimeout(r, 40));
        return "迟到的改写";
      },
    };
    const out = await rewriteRecallQuery({
      text: "那这个呢",
      recentTurns: ["召回超时怎么调"],
      runner: slow,
      cfg: { ...cfg, timeoutMs: 5 },
    });
    expect(out).toEqual({ text: "召回超时怎么调；那这个呢", source: "stitch" });
    // 等迟到的 promise 落地写缓存，再问一次：命中缓存、不再外呼。
    await new Promise((r) => setTimeout(r, 80));
    const again = await rewriteRecallQuery({
      text: "那这个呢",
      recentTurns: ["召回超时怎么调"],
      runner: slow,
      cfg: { ...cfg, timeoutMs: 5 },
    });
    expect(again).toEqual({ text: "迟到的改写", source: "cache" });
    expect(calls.n).toBe(1);
  });

  it("runner 失败进负缓存：同一句第二次不再外呼", async () => {
    const calls = { n: 0 };
    const failing: QueryRewriteRunner = {
      run: async () => {
        calls.n += 1;
        throw new Error("boom");
      },
    };
    const first = await rewriteRecallQuery({ text: "那这个呢", recentTurns: ["召回超时怎么调"], runner: failing, cfg });
    expect(first.source).toBe("stitch");
    const second = await rewriteRecallQuery({ text: "那这个呢", recentTurns: ["召回超时怎么调"], runner: failing, cfg });
    expect(second.source).toBe("stitch");
    expect(calls.n).toBe(1);
  });

  it("runner 抛错 / 返回空 → 本地拼接", async () => {
    const throwing: QueryRewriteRunner = {
      run: async () => {
        throw new Error("boom");
      },
    };
    const a = await rewriteRecallQuery({ text: "那这个呢", recentTurns: ["召回超时怎么调"], runner: throwing, cfg });
    expect(a).toEqual({ text: "召回超时怎么调；那这个呢", source: "stitch" });
    resetQueryRewriteCache();
    const b = await rewriteRecallQuery({ text: "那这个呢", recentTurns: ["召回超时怎么调"], runner: runnerOf("   "), cfg });
    expect(b.source).toBe("stitch");
  });

  it("没有 runner（llm 未配）→ 本地拼接", async () => {
    const out = await rewriteRecallQuery({ text: "那这个呢", recentTurns: ["召回超时怎么调"], cfg });
    expect(out).toEqual({ text: "召回超时怎么调；那这个呢", source: "stitch" });
  });
});

describe("recentUserTurns：只取本会话的用户原话", () => {
  const tenant = { teamId: "t1", userId: "u1", agentId: "a1" };
  const rows = [
    { role: "user", message_text: "召回超时怎么调", session_id: "s1" },
    { role: "assistant", message_text: "先看 l1Budget", session_id: "s1" },
    { role: "user", message_text: "召回超时怎么调", session_id: "s1" },
    { role: "user", message_text: "别的会话里的问题", session_id: "s2" },
    { role: "user", message_text: "精排是不是也慢", session_id: "s1" },
  ];

  it("过滤助手发言、别的会话与连续重复，保留时间顺序", async () => {
    const store = { recentL0Messages: async () => rows };
    const out = await recentUserTurns(store, tenant, { sessionKey: "s1", limit: 5 });
    expect(out).toEqual(["召回超时怎么调", "精排是不是也慢"]);
  });

  it("只取最后 limit 条", async () => {
    const store = { recentL0Messages: async () => rows };
    const out = await recentUserTurns(store, tenant, { sessionKey: "s1", limit: 1 });
    expect(out).toEqual(["精排是不是也慢"]);
  });

  it("store 没这个方法 / 抛错 → 空数组（改写退化为原文）", async () => {
    expect(await recentUserTurns(undefined, tenant, { sessionKey: "s1" })).toEqual([]);
    const bad = { recentL0Messages: async () => { throw new Error("db down"); } };
    expect(await recentUserTurns(bad, tenant, { sessionKey: "s1" })).toEqual([]);
  });
});
describe("toRewriteObservation：只有真改了才留痕", () => {
  it("llm 把短句改成长句 → 记 source/长度/轮数", () => {
    const obs = toRewriteObservation("那这个呢", { text: "召回超时怎么调；那这个呢", source: "llm" }, 2);
    expect(obs).toEqual({ source: "llm", rawChars: 4, queryChars: 12, turns: 2 });
  });

  it("source=raw（门没过）与「改了但改成一样」都不留痕", () => {
    expect(toRewriteObservation("召回超时怎么调", { text: "召回超时怎么调", source: "raw" }, 3)).toBeUndefined();
    expect(toRewriteObservation("召回超时怎么调", { text: "召回超时怎么调", source: "llm" }, 3)).toBeUndefined();
  });

  it("turns 脏值归一成非负整数（观测字段不能把 NaN 带进 journal）", () => {
    const obs = toRewriteObservation("那这个呢", { text: "召回超时怎么调；那这个呢", source: "stitch" }, Number.NaN);
    expect(obs?.turns).toBe(0);
    expect(toRewriteObservation("那这个呢", { text: "召回超时怎么调；那这个呢", source: "stitch" }, -2)?.turns).toBe(0);
  });
});
