/**
 * 情绪年龄门（2026-12-07）+ W5 注入点去重（同一句原话不许两个注入点）。
 *
 * 病灶 A（真 bug）：assembleSoulTurn 的 emotionLive 原先只判强度（> 0.01），不判年龄。
 *   一条 220 小时前记下、intensity 0.9 的读数，过了 6 个半衰期（6×36 = 216h）仍被写成
 *   「因为「选中态」走向还不确定」；而同一份数据在 turn-state-assembler 里已被判 stale
 *   —— 同一份数据两个答案。修法：情绪只在 age <= EMOTION_LIVE_HALF_LIVES × 实际半衰期时
 *   才算「此刻的原因」；过门后既不出「因为…」也不出情绪行为提示，基线语调照常渲染。
 *
 * 病灶 B（污染）：sections.behavior（带原话）与 sections.life（含逐字 evidence）各自独立
 *   渲染，同一句原话可能两处都出现，破坏 W5/ADR-0037 的「同一批事实只允许一个注入点」。
 *   修法：life 段渲染前与 behavior 行做归一化去重（互为子串且共有长度 >= 8 字则丢 life，
 *   因为 behavior 是原话、信息密度更高）；全被去重掉就是空串，空节不占位。
 *
 * 纪律：不使用 Math.random、不读真实时钟（所有 now 都写死）。
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../../store/sqlite.js";
import { EMOTION_LIVE_HALF_LIVES } from "../emotion.js";
import {
  LIFE_BEHAVIOR_OVERLAP_MIN_CHARS,
  assembleSoulTurn,
  lifeStatementDuplicatedByBehavior,
  normalizeForInjectionDedupe,
} from "../card-service.js";
import type { SoulCardStorePort } from "../card-service.js";
import type { SoulAgentLifeRow } from "../../store/soul-event-types.js";
import type { SoulEpisode } from "../types.js";

const T = { teamId: "t-age", userId: "u-age", agentId: "a-age" };
const NOW = "2026-12-07T06:05:00+08:00";
/** 夹具半衰期：门限 = EMOTION_LIVE_HALF_LIVES × 36 = 216h。 */
const HALF_LIFE_HOURS = 36;

function iso(hoursAgo: number): string {
  return new Date(Date.parse(NOW) - hoursAgo * 3600_000).toISOString();
}

/** 与 human-likeness.test.ts 同款：临时目录里建真库，结束必删。 */
function withStore(run: (store: VectorStore) => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "soul-age-"));
  const store = new VectorStore(path.join(dir, "vectors.db"), 0);
  store.init();
  if (store.isDegraded()) throw new Error("临时库初始化降级");
  return Promise.resolve(run(store)).finally(() => {
    try {
      store.close();
    } catch {
      /* 已关闭 */
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

/**
 * 种子：标签/对象/强度恒定（0.9，永远过强度门），只有「年龄」在变。
 *
 * emotionAt 传 undefined = 这一行不写该列（= 缺失）；传字符串 = 写该时刻。
 * soul_state 的 updatedAt 恒为 1 小时前（新鲜）——用来证明年龄来源是情绪时刻或 mood 行，
 * 不是 soul_state 自己的落库时刻。
 */
function seed(store: VectorStore, opts: { moodUpdatedAt: string; emotionAt?: string }): void {
  const mood = store.writeSoulMoodState(T, {
    label: "不安",
    valence: -0.8,
    arousal: 0.9,
    intensity: 0.9,
    half_life_hours: HALF_LIFE_HOURS,
    updated_at: opts.moodUpdatedAt,
  });
  if (mood === null) throw new Error("soul_mood_state 写失败：夹具无效");
  store.writeSoulState(T, {
    valence: -0.8,
    arousal: 0.9,
    baselineValence: 0,
    baselineArousal: 0.3,
    sampleCount: 9,
    emotionLabel: "不安",
    emotionObject: "选中态",
    emotionIntensity: 0.9,
    ...(opts.emotionAt === undefined ? {} : { emotionAt: opts.emotionAt }),
    updatedAt: iso(1),
  });
}

describe("情绪年龄门：情绪只在到期前才算「此刻的原因」", () => {
  it("i) age = 5×半衰期（180h）仍在门内：照常写「因为…」", async () => {
    await withStore(async (store) => {
      // 算术自证：5 个半衰期严格小于门限的 6 个半衰期。
      expect(5 * HALF_LIFE_HOURS).toBeLessThan(EMOTION_LIVE_HALF_LIVES * HALF_LIFE_HOURS);
      expect(EMOTION_LIVE_HALF_LIVES * HALF_LIFE_HOURS).toBe(216);
      seed(store, { moodUpdatedAt: iso(5 * HALF_LIFE_HOURS), emotionAt: iso(5 * HALF_LIFE_HOURS) });
      const turn = await assembleSoulTurn({ store, tenant: T, now: NOW });
      expect(turn.text).toContain("因为");
      expect(turn.text).toContain("选中态");
    });
  });

  it("ii) age = 7×半衰期（252h）已过期：不写「因为…」、不写对象，基线语调仍在", async () => {
    await withStore(async (store) => {
      seed(store, { moodUpdatedAt: iso(7 * HALF_LIFE_HOURS), emotionAt: iso(7 * HALF_LIFE_HOURS) });
      const turn = await assembleSoulTurn({ store, tenant: T, now: NOW });
      // 原因退场：既没有因果句，也没有旧情绪对象。
      expect(turn.text).not.toContain("因为");
      expect(turn.text).not.toContain("选中态");
      // 基线语调照常渲染（不是把整段心境关掉）。
      expect(turn.text).toContain("近期心境");
      expect(turn.text).toContain("底子");
    });
  });

  it("iii) emotionAt 缺失、mood.updatedAt 可解析：按 mood.updatedAt 判年龄", async () => {
    await withStore(async (store) => {
      seed(store, { moodUpdatedAt: iso(220) });
      // 夹具自证：这一行真的没有情绪时刻——否则下面那条断言证明不了兜底口径。
      const row = store.readSoulState?.(T) as { emotionAt?: unknown } | null | undefined;
      expect(String(row?.emotionAt ?? "")).toBe("");
      const stale = await assembleSoulTurn({ store, tenant: T, now: NOW });
      expect(stale.text).not.toContain("因为");
      expect(stale.text).not.toContain("选中态");
      // 反向：同一夹具只把心境挪到门内，原因必须回来（证明判的是 mood 行的时刻，
      // 而不是 soul_state 那个「1 小时前」的新鲜落库时刻）。
      seed(store, { moodUpdatedAt: iso(10) });
      const live = await assembleSoulTurn({ store, tenant: T, now: NOW });
      expect(live.text).toContain("因为");
      expect(live.text).toContain("选中态");
    });
  });

  it("iv) 两个时刻都不可解析：按 live 处理（宁可算新鲜，不误杀）", async () => {
    await withStore(async (store) => {
      seed(store, { moodUpdatedAt: "not-a-timestamp", emotionAt: "not-a-timestamp" });
      const turn = await assembleSoulTurn({ store, tenant: T, now: NOW });
      expect(turn.text).toContain("因为");
      expect(turn.text).toContain("选中态");
    });
  });
});

/** 真库里没有 episode 的公开写 API（见行为事实测试的一贯做法）：用假 store 注入。 */
function fakeStore(opts: { episodes?: SoulEpisode[]; life?: SoulAgentLifeRow[] }): SoulCardStorePort {
  return {
    readSoulState: async () => ({
      valence: -0.8,
      arousal: 0.9,
      baselineValence: 0,
      baselineArousal: 0.3,
      sampleCount: 9,
      emotionLabel: "不安",
      emotionObject: "选中态",
      emotionIntensity: 0.9,
      emotionAt: iso(2),
      updatedAt: iso(2),
    }),
    readSoulMoodState: async () => ({
      label: "不安",
      valence: -0.8,
      arousal: 0.9,
      intensity: 0.9,
      half_life_hours: HALF_LIFE_HOURS,
      updated_at: iso(2),
      cause_event_ids_json: null,
    }),
    listSoulEpisodes: async () => opts.episodes ?? [],
    listSoulAgentLife: async () => opts.life ?? [],
  } as unknown as SoulCardStorePort;
}

function behaviorEpisode(quote: string, object: string): SoulEpisode {
  return {
    episodeId: "ep-overlap",
    at: iso(3),
    day: "2026-12-07",
    kind: "daily",
    title: "阳台上的手冲",
    object,
    participants: ["何晨", "assistant"],
    userStance: "你平时怎么喝咖啡",
    agentStance: quote,
    cost: "",
    outcome: "",
    valence: 0,
    arousal: 0.3,
    intensity: 0.2,
    evidenceIds: ["r-overlap"],
    sessionId: "s-age",
    quote: null,
    affectSource: "lexicon",
  } as SoulEpisode;
}

function lifeRow(statement: string): SoulAgentLifeRow {
  return {
    life_id: "life-brew",
    field: "likes",
    statement,
    confidence: 0.9,
    status: "active",
    created_at: iso(30),
    updated_at: iso(30),
  } as SoulAgentLifeRow;
}

describe("W5 注入点去重：同一句原话不许印两遍", () => {
  it("v) behavior 与 life 的原话互为子串且 >= 8 字：life 那条不出现，behavior 在", async () => {
    // 同一句原话（15 字）：一边是 behavior 的原话，一边是 life 的逐字 evidence。
    const LONG_QUOTE = "在阳台上用手冲壶慢慢煮一杯咖啡";
    const store = fakeStore({
      episodes: [behaviorEpisode(LONG_QUOTE, "手冲")],
      life: [lifeRow("喜欢" + LONG_QUOTE)],
    });
    const turn = await assembleSoulTurn({ store, tenant: T, now: NOW, focusText: "手冲壶煮咖啡" });
    // 纯函数口径自证：归一化后 15 字 >= 8，且互为子串 -> 判为重复。
    expect(normalizeForInjectionDedupe(LONG_QUOTE).length).toBeGreaterThanOrEqual(LIFE_BEHAVIOR_OVERLAP_MIN_CHARS);
    expect(lifeStatementDuplicatedByBehavior(LONG_QUOTE, [LONG_QUOTE])).toBe(true);
    // 段级结果：behavior 在（信息密度更高的原话），life 整节不出现，也不留空标题。
    expect(turn.sections?.behavior ?? "").toContain(LONG_QUOTE);
    expect(turn.sections?.life ?? "").toBe("");
    expect(turn.sections?.life ?? "").not.toContain("你最近在过的日子");
  });

  it("vi) 只共享 4 个字：两条都保留（同话题不同句，不误杀）", async () => {
    // life 清洗后的陈述是 4 字（「喜欢」被 life-note 剥掉），且整体是 behavior 原话的子串：
    // 共有长度 4 < 8，属于「同一个话题」而不是「同一句话」，必须两条都留。
    const SHORT = "手冲咖啡";
    const BEHAVIOR_QUOTE = "手冲咖啡豆我只买那家烘焙的豆子";
    const store = fakeStore({
      episodes: [behaviorEpisode(BEHAVIOR_QUOTE, "咖啡豆")],
      life: [lifeRow("喜欢" + SHORT)],
    });
    const turn = await assembleSoulTurn({ store, tenant: T, now: NOW, focusText: "手冲咖啡" });
    expect(LIFE_BEHAVIOR_OVERLAP_MIN_CHARS).toBe(8);
    expect(normalizeForInjectionDedupe(SHORT).length).toBe(4);
    expect(lifeStatementDuplicatedByBehavior(SHORT, [BEHAVIOR_QUOTE])).toBe(false);
    expect(turn.sections?.behavior ?? "").toContain(BEHAVIOR_QUOTE);
    expect(turn.sections?.life ?? "").toContain("你最近在过的日子");
    expect(turn.sections?.life ?? "").toContain(SHORT);
  });
});
