import { describe, expect, it } from "vitest";
import { mineEpisodes, type EpisodeSourceRow } from "../episode.js";
import { toKindOverrides } from "../episode-discovery.js";

/** 规则完全判不出来的两句（实测基线：mineEpisodes 对这四句产出 0 条）。 */
const MISSED_PREFERENCE = "这段时间我更想把精力放在长期结构上，短期数字先不追";
const MISSED_DAILY = "今天下午在楼下走了半小时，脑子里一直在过上周那件事";
/** 规则认得出的一句（correction 词表命中）。 */
const RULE_CORRECTION = "不对，这个召回还是没命中，你再看看入口";

function row(recordId: string, text: string, minute = 0): EpisodeSourceRow {
  return {
    record_id: recordId,
    session_id: "s-1",
    role: "user",
    message_text: text,
    recorded_at: `2026-12-01T10:0${minute}:00.000Z`,
  };
}

function overridesOf(pairs: Array<{ id: string; kind: string; object?: string }>) {
  return toKindOverrides({
    invalid: 0,
    judgements: pairs.map((p) => ({ recordId: p.id, kind: p.kind as never, ...(p.object ? { object: p.object } : {}) })),
  });
}

describe("判读覆盖：只增不改删", () => {
  it("规则漏掉的发言因为判读进了事件池（这是 W2 的核心判据）", () => {
    const rows = [row("r-miss", MISSED_PREFERENCE, 0), row("r-daily", MISSED_DAILY, 1)];
    // 基线：规则一条都不认——否则下面的断言证明不了是判读的功劳。
    expect(mineEpisodes(rows, {}, { windowDays: 3650 }).episodes).toHaveLength(0);

    const res = mineEpisodes(rows, {}, {
      windowDays: 3650,
      kindOverrides: overridesOf([
        { id: "r-miss", kind: "preference", object: "长期结构" },
        { id: "r-daily", kind: "daily", object: "下班路上" },
      ]),
    });
    expect(res.episodes.map((e) => e.kind)).toEqual(["preference", "daily"]);
    expect(res.episodes[0]?.object).toBe("长期结构");
    expect(res.stats.llmJudged).toBe(2);
    expect(res.stats.llmAdded).toBe(2);
    expect(res.stats.llmKindChanged).toBe(0);
  });

  it("判读改掉规则判错的 kind，但规则给出的信号一条不丢", () => {
    const rows = [row("r-corr", RULE_CORRECTION, 0)];
    const base = mineEpisodes(rows, {}, { windowDays: 3650 }).episodes;
    expect(base).toHaveLength(1);
    expect(base[0]?.kind).toBe("correction");

    const res = mineEpisodes(rows, {}, {
      windowDays: 3650,
      kindOverrides: overridesOf([{ id: "r-corr", kind: "pressure" }]),
    });
    expect(res.episodes[0]?.kind).toBe("pressure");
    // 证据不因结论变化而消失：规则信号仍在，并追加来源戳与「规则原先判成什么」。
    expect(res.episodes[0]?.signals).toEqual(expect.arrayContaining(["llm:discovery", "rule:correction"]));
    const signals = res.episodes[0]?.signals ?? [];
    expect(signals.some((s) => s !== "llm:discovery" && !s.startsWith("rule:"))).toBe(true);
    expect(res.stats.llmJudged).toBe(1);
    expect(res.stats.llmAdded).toBe(0);
    expect(res.stats.llmKindChanged).toBe(1);
  });

  it("判读说了和规则一样的 kind 时只记 judged，不算改也不算补", () => {
    const res = mineEpisodes([row("r-corr", RULE_CORRECTION, 0)], {}, {
      windowDays: 3650,
      kindOverrides: overridesOf([{ id: "r-corr", kind: "correction" }]),
    });
    expect(res.stats).toMatchObject({ llmJudged: 1, llmAdded: 0, llmKindChanged: 0 });
  });

  it("长文只要判读认它是证据就不被 800 字闸砍掉（规则路会砍）", () => {
    const long = `${MISSED_PREFERENCE}。`.repeat(40);
    expect(long.length).toBeGreaterThan(800);
    expect(mineEpisodes([row("r-long", long, 0)], {}, { windowDays: 3650 }).episodes).toHaveLength(0);

    const res = mineEpisodes([row("r-long", long, 0)], {}, {
      windowDays: 3650,
      kindOverrides: overridesOf([{ id: "r-long", kind: "value_conflict", object: "长期与短期的取舍" }]),
    });
    expect(res.episodes).toHaveLength(1);
    // 注入面不会被长文灌满：事件里的原话仍是标记句截断后的短句。
    expect(res.episodes[0]?.userStance.length ?? 0).toBeLessThanOrEqual(160);
  });

  it("六七个字的判读证据不被短句闸丢掉（闸缺省 8 字，判读最小 6 字）", () => {
    const short = "先别动召回入口";
    expect(short.length).toBe(7);
    // 基线：规则不认，短句闸也判它太短。
    expect(mineEpisodes([row("r-short", short, 0)], {}, { windowDays: 3650 }).episodes).toHaveLength(0);

    const res = mineEpisodes([row("r-short", short, 0)], {}, {
      windowDays: 3650,
      kindOverrides: overridesOf([{ id: "r-short", kind: "decision", object: "召回入口" }]),
    });
    // 判读已经认定它是证据，字数不再是判据；否则判了也白判，llmJudged 还会少计。
    expect(res.episodes).toHaveLength(1);
    expect(res.episodes[0]?.kind).toBe("decision");
    expect(res.stats.llmJudged).toBe(1);
  });

  it("判读没提到的行完全走原规则（不因为开了通道就少记）", () => {
    const rows = [row("r-corr", RULE_CORRECTION, 0), row("r-miss", MISSED_PREFERENCE, 1)];
    const res = mineEpisodes(rows, {}, {
      windowDays: 3650,
      kindOverrides: overridesOf([{ id: "r-miss", kind: "preference" }]),
    });
    expect(res.episodes.map((e) => e.kind).sort()).toEqual(["correction", "preference"]);
    expect(res.stats.llmJudged).toBe(1);
    expect(res.episodes.find((e) => e.kind === "correction")?.signals).not.toContain("llm:discovery");
  });
});