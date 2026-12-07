import { describe, expect, it, vi } from "vitest";
import {
  buildEpisodeDiscoveryPrompt,
  collectDiscoveryTurns,
  createEpisodeDiscovery,
  EPISODE_DISCOVERY_SYSTEM_PROMPT,
  formatDiscoveryCursor,
  parseDiscoveryCursor,
  parseEpisodeDiscoveryOutput,
  toKindOverrides,
  type DiscoveryTurn,
} from "../episode-discovery.js";
import type { EpisodeSourceRow } from "../episode.js";

function row(over: Partial<EpisodeSourceRow> & { record_id: string; message_text: string }): EpisodeSourceRow {
  return {
    session_id: "s-1",
    role: "user",
    recorded_at: "2026-12-01T10:00:00.000Z",
    ...over,
  };
}

function turn(over: Partial<DiscoveryTurn> & { recordId: string }): DiscoveryTurn {
  return { at: "2026-12-01T10:00:00.000Z", sessionId: "s-1", text: "这段时间我更想把精力放在长期结构上", ...over };
}

describe("游标：只处理严格晚于它的行", () => {
  it("格式化与解析互逆", () => {
    const c = { at: "2026-12-01T10:00:00.000Z", recordId: "r-9" };
    expect(parseDiscoveryCursor(formatDiscoveryCursor(c))).toEqual(c);
  });

  it("残缺/非法时刻/空串都退回没有游标", () => {
    expect(parseDiscoveryCursor("")).toBeUndefined();
    expect(parseDiscoveryCursor(undefined)).toBeUndefined();
    expect(parseDiscoveryCursor("没有分隔符")).toBeUndefined();
    expect(parseDiscoveryCursor("|r-1")).toBeUndefined();
    expect(parseDiscoveryCursor("2026-12-01T10:00:00.000Z|")).toBeUndefined();
    expect(parseDiscoveryCursor("不是时刻|r-1")).toBeUndefined();
  });
});

describe("collectDiscoveryTurns：挑哪些轮去判", () => {
  it("只取用户原话，且按游标严格剥掉已判过的", () => {
    const rows = [
      row({ record_id: "r-1", message_text: "我在想把这个项目的节奏放慢一点" }),
      row({ record_id: "r-2", role: "assistant", message_text: "那我先把上游依赖摸清楚" }),
      row({ record_id: "r-3", message_text: "今天下午在楼下走了半小时，脑子里一直在过上周那件事" }),
    ];
    const all = collectDiscoveryTurns(rows);
    expect(all.map((t) => t.recordId)).toEqual(["r-1", "r-3"]);
    const after = collectDiscoveryTurns(rows, { after: { at: "2026-12-01T10:00:00.000Z", recordId: "r-1" } });
    expect(after.map((t) => t.recordId)).toEqual(["r-3"]);
  });

  it("同一毫秒的两行按 recordId 比序，不会互相挡住", () => {
    const rows = [
      row({ record_id: "r-a", message_text: "我在想把这个项目的节奏放慢一点" }),
      row({ record_id: "r-b", message_text: "今天下午在楼下走了半小时，脑子里一直在过上周那件事" }),
    ];
    const after = collectDiscoveryTurns(rows, { after: { at: "2026-12-01T10:00:00.000Z", recordId: "r-a" } });
    expect(after.map((t) => t.recordId)).toEqual(["r-b"]);
  });

  it("短句与空文本不送判：判读不该把寒暄当证据", () => {
    const rows = [
      row({ record_id: "r-1", message_text: "好的" }),
      row({ record_id: "r-2", message_text: "   " }),
      row({ record_id: "r-3", message_text: "收到，那我先跑一遍复现，把结论贴回来" }),
    ];
    expect(collectDiscoveryTurns(rows).map((t) => t.recordId)).toEqual(["r-3"]);
  });

  it("带上同会话里前后各一条助手回复，方便判这轮是不是冲我的交付来的", () => {
    const rows = [
      row({ record_id: "r-1", role: "assistant", message_text: "我先跑了一遍复现，日志里没看到那个报错" }),
      row({ record_id: "r-2", message_text: "不对，这个召回还是没命中，你再看看入口" }),
      row({ record_id: "r-3", role: "assistant", message_text: "我去看检索入口的改写那一段" }),
    ];
    const [t] = collectDiscoveryTurns(rows);
    expect(t.prevAssistant).toContain("我先跑了一遍复现");
    expect(t.nextAssistant).toContain("检索入口");
  });

  it("超出上限时保最新的一批：判读要追的是她此刻的样子，不是追积压", () => {
    const rows = ["一", "二", "三", "四"].map((tag, i) =>
      row({
        record_id: `r-${i + 1}`,
        message_text: `我在想把这个项目的第${tag}段节奏放慢一点` ,
        recorded_at: `2026-12-01T10:0${i}:00.000Z`,
      }),
    );
    expect(collectDiscoveryTurns(rows, { maxTurns: 2 }).map((t) => t.recordId)).toEqual(["r-3", "r-4"]);
  });

  it("timestamp 秒与毫秒都认，缺时刻的行直接跳过", () => {
    const rows = [
      row({ record_id: "r-1", message_text: "我在想把这个项目的节奏放慢一点", recorded_at: undefined, timestamp: 1_764_590_400 }),
      row({ record_id: "r-2", message_text: "今天下午在楼下走了半小时，脑子里一直在过上周那件事", recorded_at: undefined, timestamp: 1_764_590_400_000 }),
      row({ record_id: "r-3", message_text: "以后遇到这种链路问题，我倾向先把上下游都看一遍", recorded_at: undefined }),
    ];
    expect(collectDiscoveryTurns(rows).map((t) => t.recordId)).toEqual(["r-1", "r-2"]);
  });
});

describe("解析判读输出：说胡话必须与没意见可区分", () => {
  const ids = new Set(["r-1", "r-2"]);

  it("正常对象形态", () => {
    const res = parseEpisodeDiscoveryOutput(
      JSON.stringify({ events: [{ id: "r-1", kind: "preference", object: "长期结构" }] }),
      ids,
    );
    expect(res.invalid).toBe(0);
    expect(res.judgements).toEqual([{ recordId: "r-1", kind: "preference", object: "长期结构" }]);
  });

  it("围栏里的 JSON 与裸数组都认", () => {
    const fenced = parseEpisodeDiscoveryOutput("```json\n{\"events\":[{\"id\":\"r-1\",\"kind\":\"daily\"}]}\n```", ids);
    expect(fenced.judgements).toEqual([{ recordId: "r-1", kind: "daily" }]);
    const bare = parseEpisodeDiscoveryOutput(JSON.stringify([{ id: "r-2", kind: "tease" }]), ids);
    expect(bare.judgements).toEqual([{ recordId: "r-2", kind: "tease" }]);
  });

  it("未知类别、未知 id、重复 id 各记一条 invalid，且不进 judgements", () => {
    const res = parseEpisodeDiscoveryOutput(
      JSON.stringify({
        events: [
          { id: "r-1", kind: "非常有道理" },
          { id: "r-9", kind: "daily" },
          { id: "r-2", kind: "daily" },
          { id: "r-2", kind: "tease" },
        ],
      }),
      ids,
    );
    expect(res.invalid).toBe(3);
    expect(res.judgements).toEqual([{ recordId: "r-2", kind: "daily" }]);
  });

  it("畸形输出不抛：空 judgements + 一条 invalid", () => {
    expect(parseEpisodeDiscoveryOutput("我不知道", ids)).toEqual({ judgements: [], invalid: 1 });
    expect(parseEpisodeDiscoveryOutput("{不是 json}", ids)).toEqual({ judgements: [], invalid: 1 });
    expect(parseEpisodeDiscoveryOutput(JSON.stringify({ events: "r-1" }), ids)).toEqual({ judgements: [], invalid: 1 });
  });

  it("明说没有证据是正常结果（invalid=0）", () => {
    expect(parseEpisodeDiscoveryOutput(JSON.stringify({ events: [] }), ids)).toEqual({ judgements: [], invalid: 0 });
  });

  it("object 折空白并截到 48 字，空的就不写键", () => {
    const res = parseEpisodeDiscoveryOutput(
      JSON.stringify({
        events: [
          { id: "r-1", kind: "affect", object: "  长期   结构  " },
          { id: "r-2", kind: "affect", object: "   " },
        ],
      }),
      ids,
    );
    expect(res.judgements[0].object).toBe("长期 结构");
    expect("object" in res.judgements[1]).toBe(false);
  });
});

describe("prompt：只给事实，不给结论", () => {
  it("逐条带 id/时刻/他说，且带上两侧回复", () => {
    const prompt = buildEpisodeDiscoveryPrompt([
      turn({ recordId: "r-1", text: "不对，这个召回还是没命中", prevAssistant: "我先跑了一遍复现", nextAssistant: "我去看检索入口" }),
    ]);
    expect(prompt).toContain("id=r-1");
    expect(prompt).toContain("我上一句：我先跑了一遍复现");
    expect(prompt).toContain("我下一句：我去看检索入口");
    expect(prompt).toContain("他说：不对，这个召回还是没命中");
  });

  it("系统提示词列全类别，且不含任何轴读数或已有结论（信息屏障）", () => {
    expect(EPISODE_DISCOVERY_SYSTEM_PROMPT).toContain("preference");
    expect(EPISODE_DISCOVERY_SYSTEM_PROMPT).toContain("daily");
    expect(EPISODE_DISCOVERY_SYSTEM_PROMPT).not.toContain("warmth");
    expect(EPISODE_DISCOVERY_SYSTEM_PROMPT).not.toMatch(/\d\.\d{2}/u);
  });
});

describe("createEpisodeDiscovery：判读是增强，不是前置", () => {
  it("没有轮次就不外呼", async () => {
    const run = vi.fn(async () => "{}");
    const discovery = createEpisodeDiscovery({ run });
    expect(await discovery([])).toEqual({ judgements: [], invalid: 0 });
    expect(run).not.toHaveBeenCalled();
  });

  it("推理吃光 token 时只重试一次，之后照常解析", async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(new Error("empty response (finishReason=length)"))
      .mockResolvedValueOnce(JSON.stringify({ events: [{ id: "r-1", kind: "preference" }] }));
    const discovery = createEpisodeDiscovery({ run });
    const res = await discovery([turn({ recordId: "r-1" })]);
    expect(run).toHaveBeenCalledTimes(2);
    expect(res.judgements).toEqual([{ recordId: "r-1", kind: "preference" }]);
  });

  it("别的错误照抛：那是我该看见的故障，不是判读没意见", async () => {
    const run = vi.fn(async () => {
      throw new Error("model not configured");
    });
    const discovery = createEpisodeDiscovery({ run });
    await expect(discovery([turn({ recordId: "r-1" })])).rejects.toThrow("model not configured");
  });

  it("输出是垃圾时给空结果而不是把整轮维护带崩", async () => {
    const run = vi.fn(async () => "我想了想，觉得都挺重要的");
    const discovery = createEpisodeDiscovery({ run });
    expect(await discovery([turn({ recordId: "r-1" })])).toEqual({ judgements: [], invalid: 1 });
  });
});

describe("toKindOverrides：覆盖表", () => {
  it("重复 id 取第一条，来源戳统一", () => {
    const map = toKindOverrides({
      invalid: 0,
      judgements: [
        { recordId: "r-1", kind: "preference", object: "长期结构" },
        { recordId: "r-1", kind: "daily" },
      ],
    });
    expect(map.size).toBe(1);
    expect(map.get("r-1")).toEqual({ kind: "preference", object: "长期结构", signal: "llm:discovery" });
  });
});