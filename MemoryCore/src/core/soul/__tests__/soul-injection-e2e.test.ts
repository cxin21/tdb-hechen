/**
 * 端到端注入（临时库、不联网、不调 LLM）：自评读数 → 维护轮次 → 状态/心境/注入行。
 *
 * ADR-0032 之前，这一层证的是「24 个情绪标签都能从对话里用规则挖出来」。规则链已经删掉，
 * 标签现在只有一个来源：模型每轮读完这条对话写下的那一行读数。所以这里改证新链：
 *   1 读数落库后，维护轮次把它积成心境，并把「此刻是哪条情绪」原样写进 soul_state；
 *   2 注入行说得出口对象与原因（不是只有「心情偏低」）；
 *   3 注意力与情绪门按读数生效；
 *   4 worker 不再自己造情绪行——库里的行数就等于写进来的读数条数。
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../../store/sqlite.js";
import type { L0Record } from "../../store/types.js";
import { runSoulMaintenance } from "../worker.js";
import {
  moodAttention,
  moodFocusOf,
  moodGrowthGate,
  renderMoodLine,
  type SoulMoodState,
} from "../emotion.js";
import type { SoulEmotionRecord } from "../types.js";

const T = { teamId: "t-inj", userId: "u-inj", agentId: "a-inj" };
const NOW = "2026-11-01T02:00:00.000Z";
const READING_VERSION = "llm-self-appraisal-v1";

function l0(id: string, role: string, text: string, at: string): L0Record {
  return {
    id,
    sessionKey: "s-inj-1",
    sessionId: "s-inj-1",
    taskId: "task-inj",
    role,
    messageText: text,
    recordedAt: at,
    timestamp: Date.parse(at),
    ...T,
  };
}

/** 生产写路径的那一行：episodeId 以 #after 结尾，phase=after，带原话与时刻。 */
function reading(
  id: string,
  object: string,
  label: string,
  valence: number,
  at: string,
): SoulEmotionRecord {
  return {
    episodeId: `${id}#after`,
    at,
    object,
    label,
    valence,
    arousal: 0.6,
    intensity: Math.abs(valence),
    agency: "self",
    templateVersion: READING_VERSION,
    appraisedAt: at,
    phase: "after",
    turnId: id,
    evidenceQuote: "这个按钮的选中态不对",
  };
}

const ROWS: L0Record[] = [
  l0("u1", "user", "这个按钮的选中态不对，你改坏了", "2026-11-01T00:10:00.000Z"),
  l0("a1", "assistant", "我漏了，这就补上。", "2026-11-01T00:11:00.000Z"),
  l0("u2", "user", "界面配色也一起看一下，我不认同这个取舍", "2026-11-01T00:20:00.000Z"),
  l0("a2", "assistant", "我把两种做法的成本列一下", "2026-11-01T00:21:00.000Z"),
];

/** 最近的读数是「欣慰（正向）」，前两条是同一对象上的「不安」——复发与翻转都读得到。 */
const READINGS: SoulEmotionRecord[] = [
  reading("r-1", "选中态", "不安", -0.6, "2026-11-01T01:00:00.000Z"),
  reading("r-2", "选中态", "不安", -0.5, "2026-11-01T01:20:00.000Z"),
  reading("r-3", "方案取舍", "欣慰", 0.6, "2026-11-01T01:40:00.000Z"),
];

async function run(seed: SoulEmotionRecord[]): Promise<{
  state: Record<string, unknown> | null;
  mood: SoulMoodState;
  history: SoulEmotionRecord[];
}> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "soul-inj-"));
  const store = new VectorStore(path.join(dir, "vectors.db"), 0);
  try {
    store.init();
    if (store.isDegraded()) throw new Error("临时库初始化降级");
    for (const row of ROWS) store.upsertL0(row, undefined);
    if (seed.length > 0) store.commitSoulEmotions?.(T, seed);
    await runSoulMaintenance({
      store,
      tenant: T,
      now: NOW,
      config: { episodeWindowDays: 30, updateIntervalHours: 0, emotionHalfLifeHours: 3 },
      trigger: "manual",
      llmCallBudget: 0,
    });
    const raw = (await store.readSoulState?.(T)) as Record<string, unknown> | null;
    const mood: SoulMoodState = {
      valence: typeof raw?.valence === "number" ? raw.valence : 0,
      arousal: typeof raw?.arousal === "number" ? raw.arousal : 0,
      baselineValence: typeof raw?.baselineValence === "number" ? raw.baselineValence : 0,
      baselineArousal: typeof raw?.baselineArousal === "number" ? raw.baselineArousal : 0.3,
      updatedAt: typeof raw?.updatedAt === "string" ? raw.updatedAt : NOW,
      sampleCount: typeof raw?.sampleCount === "number" ? raw.sampleCount : 0,
      emotion:
        raw?.emotionObject && raw?.emotionLabel
          ? {
              object: String(raw.emotionObject),
              label: String(raw.emotionLabel),
              intensity: typeof raw.emotionIntensity === "number" ? raw.emotionIntensity : 0,
              at: typeof raw.emotionAt === "string" ? raw.emotionAt : NOW,
            }
          : undefined,
    };
    const history = ((await store.listSoulEmotions?.(T, { limit: 200 })) ?? []) as SoulEmotionRecord[];
    return { state: raw, mood, history };
  } finally {
    try { store.close(); } catch { /* 已关闭 */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("端到端注入：读数决定状态、心境与注入行", () => {
  it("三条读数 → 状态取最近一条、心境积分、注入行说得出对象", async () => {
    const out = await run(READINGS);
    expect(out.state?.emotionLabel).toBe("欣慰");
    expect(out.state?.emotionObject).toBe("方案取舍");
    expect(Number(out.state?.emotionIntensity)).toBeCloseTo(0.6, 6);
    expect(out.state?.emotionAt).toBe("2026-11-01T01:40:00.000Z");
    // 三条读数都被积进心境（样本数是累计量）。
    expect(out.mood.sampleCount).toBeGreaterThanOrEqual(3);
    // 心境是三条读数的加权和（两负一正），符号由总量决定；「此刻是哪条情绪」
    // 才取最近一条。两者分开，正是 ADR-0032 要的「状态是事实、标签是最近读数」。
    expect(out.mood.valence).toBeLessThan(0);

    // 注入行：对象必须出现在句子里，不能只有「心情偏高」。
    const attention = moodAttention(out.mood);
    expect(attention.object).toBe("方案取舍");
    expect(attention.focus).not.toBe("none");
    const line = renderMoodLine(out.mood);
    expect(line).toContain("近期心境");
    expect(line).toContain("方案取舍");

    // worker 不再自己造情绪行：库里恰好是写进来的三条，标签与版本原样保留。
    expect(out.history).toHaveLength(READINGS.length);
    expect(out.history.map((h) => h.episodeId).sort()).toEqual(
      READINGS.map((r) => r.episodeId).sort(),
    );
    expect(out.history.every((h) => h.phase === "after")).toBe(true);
    expect(out.history.every((h) => h.templateVersion === READING_VERSION)).toBe(true);
  });

  it("没有读数时状态不编造情绪：标签留空、注意力无对象", async () => {
    const out = await run([]);
    expect(out.state?.emotionLabel ?? "").toBe("");
    expect(out.state?.emotionObject ?? "").toBe("");
    expect(out.mood.sampleCount).toBe(0);
    expect(out.mood.valence).toBe(0);
    expect(moodAttention(out.mood).focus).toBe("none");
  });

  it("自评标签决定判断落点：自我向的门只观测、修复向不拦", async () => {
    const out = await run([reading("r-4", "选错的列", "不安", -0.5, "2026-11-01T01:50:00.000Z")]);
    expect(moodFocusOf(String(out.state?.emotionLabel))).toBe("self");
    expect(moodGrowthGate({ focus: "self", object: "选错的列", count: 2, repaired: false })?.defer ?? [])
      .toContain("identity");
    // 修复向情绪不拦：这不是永久封禁，是排期。
    expect(moodGrowthGate({ focus: "repair", object: "选错的列", count: 3, repaired: false })).toBeNull();
  });
});
