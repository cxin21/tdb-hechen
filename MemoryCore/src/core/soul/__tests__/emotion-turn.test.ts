import { describe, expect, it } from "vitest";
import {
  ageText,
  appraiseEmotionTurn,
  EMOTION_TEMPLATE_VERSION,
  latestAfterReading,
  readingOfRecord,
} from "../emotion-turn.js";
import type { SoulEmotionRecord } from "../types.js";

/** 内存假店：只实现写路径需要的两个口，主键语义照 soul_emotions（episode_id 幂等）。 */
function fakeStore(seed: SoulEmotionRecord[] = []) {
  const rows = [...seed];
  return {
    rows,
    listSoulEmotions: (_t: unknown, opts?: { phase?: "before" | "after"; limit?: number }) =>
      rows
        .filter((r) => (opts?.phase === undefined ? true : r.phase === opts.phase))
        .sort((a, b) => (a.appraisedAt < b.appraisedAt ? 1 : -1))
        .slice(0, opts?.limit ?? 500),
    commitSoulEmotions: (_t: unknown, next: SoulEmotionRecord[]) => {
      let inserted = 0;
      for (const r of next) {
        if (rows.some((x) => x.episodeId === r.episodeId)) continue;
        rows.push(r);
        inserted += 1;
      }
      return { inserted };
    },
  };
}

function runnerReturning(text: string) {
  const calls: string[] = [];
  return {
    calls,
    run: async (params: { prompt: string }) => {
      calls.push(params.prompt);
      return text;
    },
  };
}

const MSG = "召回又把不相关的记忆塞进来了，你是不是又没跑测试就推了？";

const GOOD = JSON.stringify({
  before: { label: "心里有点悬着", valence: -0.2, arousal: 0.3 },
  after: { label: "被这句话戳得有点窘", valence: -0.45, arousal: 0.55 },
  trigger: { quote: "又没跑测试就推了", referent: "他指出的这次推送" },
});

describe("appraiseEmotionTurn", () => {
  it("成功时落 before/after 两行，带 turnId 与原话", async () => {
    const store = fakeStore();
    const res = await appraiseEmotionTurn({
      store,
      runner: runnerReturning(GOOD),
      session: "s1",
      turnId: "t-abc",
      message: MSG,
      now: "2026-12-06T15:00:00.000Z",
    });
    expect(res.ok).toBe(true);
    expect(store.rows.map((r) => r.phase)).toEqual(["before", "after"]);
    expect(store.rows.map((r) => r.episodeId)).toEqual(["t-abc#before", "t-abc#after"]);
    expect(store.rows.every((r) => r.turnId === "t-abc")).toBe(true);
    expect(store.rows.every((r) => r.evidenceQuote === "又没跑测试就推了")).toBe(true);
    expect(store.rows.every((r) => r.templateVersion === EMOTION_TEMPLATE_VERSION)).toBe(true);
    expect(store.rows[1]!.valence).toBeCloseTo(-0.45);
    // intensity 只是 |v| 的镜像，不是第二个自由度。
    expect(store.rows[1]!.intensity).toBeCloseTo(0.45);
  });

  it("同一轮重放是幂等的：不新增行", async () => {
    const store = fakeStore();
    const run = () =>
      appraiseEmotionTurn({ store, runner: runnerReturning(GOOD), session: "s1", turnId: "t-abc", message: MSG, now: "2026-12-06T15:00:00.000Z" });
    await run();
    const second = await run();
    expect(store.rows).toHaveLength(2);
    expect(second.ok && second.inserted).toBe(0);
  });

  it("没有 prior 时模型给 before:null，只落 after 一行", async () => {
    const store = fakeStore();
    const raw = JSON.stringify({
      before: null,
      after: { label: "被戳了一下", valence: -0.4, arousal: 0.5 },
      trigger: { quote: "又没跑测试就推了", referent: "这次推送" },
    });
    await appraiseEmotionTurn({ store, runner: runnerReturning(raw), session: "s1", turnId: "t1", message: MSG, now: "2026-12-06T15:00:00.000Z" });
    expect(store.rows.map((r) => r.phase)).toEqual(["after"]);
  });

  it("闸门不过就一行不写（G3 指不出原话）", async () => {
    const store = fakeStore();
    const raw = JSON.stringify({
      before: null,
      after: { label: "烦", valence: -0.5, arousal: 0.5 },
      trigger: { quote: "你总是不认真", referent: "他" },
    });
    const res = await appraiseEmotionTurn({ store, runner: runnerReturning(raw), session: "s1", turnId: "t1", message: MSG, now: "2026-12-06T15:00:00.000Z" });
    expect(res.ok).toBe(false);
    expect(res.ok === false && res.miss).toBe("gate:G3");
    expect(store.rows).toHaveLength(0);
  });

  it("超时=没有读数，不拿 prior 凑", async () => {
    const seed: SoulEmotionRecord[] = [
      {
        episodeId: "old#after",
        at: "2026-12-03T10:00:00.000Z",
        object: "旧事",
        label: "有点闷",
        valence: -0.3,
        arousal: 0.3,
        intensity: 0.3,
        templateVersion: EMOTION_TEMPLATE_VERSION,
        appraisedAt: "2026-12-03T10:00:00.000Z",
        phase: "after",
        turnId: "old",
        evidenceQuote: "算了",
      },
    ];
    const store = fakeStore(seed);
    const runner = { run: async () => { throw new Error("Request timed out after 1500ms"); } };
    const res = await appraiseEmotionTurn({ store, runner, session: "s1", turnId: "t1", message: MSG, now: "2026-12-06T15:00:00.000Z" });
    expect(res.ok).toBe(false);
    expect(res.ok === false && res.miss).toBe("llm-timeout");
    expect(store.rows).toHaveLength(1);
    expect(res.ok === false && res.prior?.reading.label).toBe("有点闷");
  });

  it("空消息不调模型", async () => {
    const store = fakeStore();
    const runner = runnerReturning(GOOD);
    const res = await appraiseEmotionTurn({ store, runner, session: "s1", turnId: "t1", message: "   ", now: "2026-12-06T15:00:00.000Z" });
    expect(res.ok === false && res.miss).toBe("no-message");
    expect(runner.calls).toHaveLength(0);
  });
});

describe("读数读取", () => {
  it("label 空串读成 null（当时判没有明显情绪）", () => {
    const rec = {
      episodeId: "x#after",
      at: "2026-12-06T15:00:00.000Z",
      object: "",
      label: "  ",
      valence: 0.1,
      arousal: 0.2,
      intensity: 0.1,
      templateVersion: EMOTION_TEMPLATE_VERSION,
      appraisedAt: "2026-12-06T15:00:00.000Z",
    } as SoulEmotionRecord;
    expect(readingOfRecord(rec).label).toBeNull();
  });

  it("只认 phase=after 的最新一条", async () => {
    const mk = (id: string, at: string, phase: "before" | "after", v: number): SoulEmotionRecord => ({
      episodeId: id,
      at,
      object: "",
      label: "标签",
      valence: v,
      arousal: 0.3,
      intensity: Math.abs(v),
      templateVersion: EMOTION_TEMPLATE_VERSION,
      appraisedAt: at,
      phase,
    });
    const store = fakeStore([
      mk("a#before", "2026-12-06T14:00:00.000Z", "before", 0.9),
      mk("a#after", "2026-12-06T14:00:00.000Z", "after", -0.4),
    ]);
    expect((await latestAfterReading(store))?.rec.valence).toBeCloseTo(-0.4);
  });
});

describe("ageText", () => {
  it("按量级说人话", () => {
    expect(ageText("2026-12-06T14:59:40.000Z", "2026-12-06T15:00:00.000Z")).toBe("刚刚");
    expect(ageText("2026-12-06T14:20:00.000Z", "2026-12-06T15:00:00.000Z")).toBe("40 分钟前");
    expect(ageText("2026-12-06T09:00:00.000Z", "2026-12-06T15:00:00.000Z")).toBe("6 小时前");
    expect(ageText("2026-12-03T15:00:00.000Z", "2026-12-06T15:00:00.000Z")).toBe("3 天前");
  });
});
