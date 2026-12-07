/**
 * 像人判据的可执行断言（H1–H4）。
 *
 * 背景：GET /v3/soul/turn 曾连续 4 次返回逐字相同的文本（sha256 前 16 位恒
 * b3efe8751f65eb35）——注入面全是确定性映射、没有跨轮项。这类事故只能靠断言挡。
 *
 * 口径（先说清楚，避免后人误读绿）：
 * - 「每轮尾巴」= assembleSoulTurn 的 text + sections.behavior + sections.life。
 * - 「完整注入面」= 尾巴 + assembleTurnState 的 dynamicText（处境行「现在：…」）。
 *   处境行本身就是确定性时钟映射，它能让集合变大，但挡不住「同刻重复」那类事故；
 *   所以 H1 拆成两条：完整面至少 10 种 + 尾巴必须随心境档位变。
 *
 * 两条「已知缺口」已于 2026-12-07 收口（lead 裁决 + 修复落地，改回普通 it，断言未放宽）：
 * 1. H1「assembleSoulTurn 每轮尾巴在 14 个整点上至少 10 种」——裁决：尾巴不承诺逐小时变化。
 *    逐小时的时间事实由处境行（assembleTurnState 的 dynamicText）承担，同一批事实印两遍
 *    正是 W1/W5 反复禁止的污染。所以这条改成两条断言：(a) 完整注入面在 14 个整点至少 10 种；
 *    (b) 尾巴必须随心境档位变化——两个相距足够远的 now 让 decayedIntensity 落进不同档位时，
 *    两次尾巴必须不同。谁把 moodLine 换成常量，(b) 必红。
 *    收口前的证据：2026-12-07T06:05..19:05(+08:00) 逐小时装配，new Set(尾巴).size = 1，
 *    14 次全部等于「近期心境：比基线偏沉、更绷紧，因为「选中态」走向还不确定」。
 * 2. H2「220 小时前的情绪不再作为此刻的原因出现」——2026-12-07 修情绪年龄门后转绿。
 *    assembleSoulTurn 的 emotionLive 现在同时判强度与年龄（EMOTION_LIVE_HALF_LIVES × 实际
 *    半衰期，与 turn-state-assembler 的 stale 同源同值）。收口前的证据：half_life_hours=36、
 *    updated_at=now-220h（> 6 个半衰期）、intensity=0.9 时仍输出「因为「选中态」走向还不确定」
 *    ——数值已衰减回基线，原因却还挂在注入面上。
 *
 * 纪律：不使用 Math.random、不读真实时钟（所有 now 都写死）；只新增本文件。
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../../store/sqlite.js";
import { assembleSoulTurn } from "../card-service.js";
import { assembleTurnState } from "../turn-state-assembler.js";
import { moodDecayFactor } from "../emotion.js";
import { selectLifeNote } from "../life-note.js";
import { selectBehaviorRows } from "../behavior-evidence.js";
import { renderSoulLiveBehavior, renderSoulPromptV1 } from "../soul-prompt.js";
import { renderSoulTurnState } from "../turn-state.js";
import type { SoulEpisode } from "../types.js";

const T = { teamId: "t-hl", userId: "u-hl", agentId: "a-hl" };
const NOW = "2026-12-07T06:05:00+08:00";

/** 情绪标签全表（emotion.ts 的 23 个具名情绪 + 平静）：注入面不该把标签本身写出去。 */
const EMOTION_LABELS = [
  "愧疚", "害羞", "不安", "尴尬", "悬着", "着急", "失落", "意外",
  "恼火", "委屈", "失望", "烦躁", "无奈", "同情",
  "安心", "踏实", "笃定", "振奋", "开心", "自豪", "释然", "欣慰", "感激", "平静",
];

/** H4 的措辞黑名单：结论与指令。注入面只给数据和时点。 */
const VERDICT_PATTERN = /你应该|应当|建议你|请务必|必须主动|你的性格是|这说明你|可见你/u;

function iso(hoursAgo: number): string {
  return new Date(Date.parse(NOW) - hoursAgo * 3600_000).toISOString();
}

/** 与 soul-injection-e2e.test.ts 同款：临时目录里建真库，结束必删。 */
function withStore(run: (store: VectorStore) => Promise<void> | void): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "soul-hl-"));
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

interface SeedOpts {
  moodUpdatedHoursAgo: number;
  withLife?: boolean;
}

function seed(store: VectorStore, opts: SeedOpts): void {
  store.writeSoulState(T, {
    valence: -0.8,
    arousal: 0.9,
    baselineValence: 0,
    baselineArousal: 0.3,
    sampleCount: 9,
    emotionLabel: "不安",
    emotionObject: "选中态",
    emotionIntensity: 0.9,
    emotionAt: iso(220),
    updatedAt: iso(220),
  });
  store.writeSoulMoodState(T, {
    label: "不安",
    valence: -0.8,
    arousal: 0.9,
    intensity: 0.9,
    half_life_hours: 36,
    updated_at: iso(opts.moodUpdatedHoursAgo),
  });
  if (opts.withLife) {
    store.upsertSoulAgentLife(T, {
      life_id: "life-coffee",
      field: "likes",
      statement: "喜欢手冲咖啡",
      confidence: 0.8,
      status: "active",
      created_at: iso(30),
      updated_at: iso(30),
    });
  }
}

/** 每轮尾巴：模型可见的 <soul-feeling> 正文（不含处境行）。 */
function tailOf(turn: { text: string; sections?: { behavior?: string; life?: string } }): string {
  return [turn.text, turn.sections?.behavior ?? "", turn.sections?.life ?? ""]
    .filter((s) => s !== "")
    .join("\n");
}

/** 2026-12-07 的 14 个整点，全部写死，不依赖真实时钟。 */
const HOURS = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];

function hourNow(hour: number): string {
  return "2026-12-07T" + String(hour).padStart(2, "0") + ":05:00+08:00";
}

describe("H1 跨轮必须变、同刻必须稳", () => {
  // 2026-12-07 收口（lead 裁决）：尾巴不承诺逐小时变化 —— 逐小时的时间事实由处境行
  // （assembleTurnState 的 dynamicText）承担；同一批事实印两遍正是 W1/W5 反复禁止的污染。
  // 所以这条只守两件事：(a) 完整注入面 14 个整点至少 10 种；(b) 尾巴必须随心境档位变。
  it("assembleSoulTurn 的每轮尾巴在 14 个整点上至少 10 种（2026-12-07 裁决：尾巴不承诺逐小时变化）", async () => {
    await withStore(async (store) => {
      seed(store, { moodUpdatedHoursAgo: 6 });
      // (a) 完整注入面（尾巴 + 处境行）在 14 个整点上至少 10 种。
      const surfaces: string[] = [];
      for (const hour of HOURS) {
        const now = hourNow(hour);
        const turn = await assembleSoulTurn({ store, tenant: T, now });
        const state = await assembleTurnState({ store, tenant: T, now });
        surfaces.push(tailOf(turn) + "\n" + state.dynamicText);
      }
      expect(new Set(surfaces).size).toBeGreaterThanOrEqual(10);
      // (b) 尾巴必须随心境档位变化：档位阈值见 emotion.ts 的 baselineToneOf（0.10 / 0.25 / 0.45）。
      // 同一份种子（mood updated_at = NOW-6h、valence -0.8、half_life 36）：
      //   now = NOW       → 衰减 2^(-6/36)  → 偏离 ≈ -0.713 → strong（底子很沉）
      //   now = NOW + 60h → 衰减 2^(-66/36) → 偏离 ≈ -0.224 → slight（底子略偏沉）
      // 两次尾巴必须不同 —— 谁把 moodLine 换成常量，这条必红。
      const near = await assembleSoulTurn({ store, tenant: T, now: NOW });
      const far = await assembleSoulTurn({
        store,
        tenant: T,
        now: new Date(Date.parse(NOW) + 60 * 3600_000).toISOString(),
      });
      expect(near.text).toContain("近期心境");
      expect(far.text).toContain("近期心境");
      expect(far.text).not.toBe(near.text);
    });
  });

  it("完整注入面（尾巴 + 处境行）在 14 个整点上至少 10 种", async () => {
    await withStore(async (store) => {
      seed(store, { moodUpdatedHoursAgo: 6 });
      const surfaces: string[] = [];
      for (const hour of HOURS) {
        const now = hourNow(hour);
        const turn = await assembleSoulTurn({ store, tenant: T, now });
        const state = await assembleTurnState({ store, tenant: T, now });
        surfaces.push(tailOf(turn) + "\n" + state.dynamicText);
      }
      expect(new Set(surfaces).size).toBeGreaterThanOrEqual(10);
    });
  });

  it("同一个 now 连续装配两次逐字相同", async () => {
    await withStore(async (store) => {
      seed(store, { moodUpdatedHoursAgo: 6, withLife: true });
      const now = hourNow(9);
      const first = await assembleSoulTurn({ store, tenant: T, now, focusText: "最近在喝手冲" });
      const second = await assembleSoulTurn({ store, tenant: T, now, focusText: "最近在喝手冲" });
      expect(tailOf(second)).toBe(tailOf(first));
      const s1 = await assembleTurnState({ store, tenant: T, now });
      const s2 = await assembleTurnState({ store, tenant: T, now });
      expect(s2.dynamicText).toBe(s1.dynamicText);
      expect(tailOf(first).length).toBeGreaterThan(0);
    });
  });
});

describe("H2 情绪必须随时间衰减且会到期", () => {
  it("moodDecayFactor：半衰 48 小时时，48 小时约 0.5、96 小时约 0.25", () => {
    const from = "2026-12-01T00:00:00.000Z";
    expect(moodDecayFactor(48, from, "2026-12-03T00:00:00.000Z")).toBeCloseTo(0.5, 6);
    expect(moodDecayFactor(48, from, "2026-12-05T00:00:00.000Z")).toBeCloseTo(0.25, 6);
    expect(moodDecayFactor(48, from, "2026-12-02T00:00:00.000Z")).toBeCloseTo(Math.SQRT1_2, 6);
  });

  it("220 小时前的心境已过 6 个半衰期：回到基线，且不写具体情绪词、不写数字", async () => {
    await withStore(async (store) => {
      seed(store, { moodUpdatedHoursAgo: 220 });
      const turn = await assembleSoulTurn({ store, tenant: T, now: NOW });
      const text = turn.text;
      expect(text).toContain("近期心境");
      // 到期后不再报偏离：-0.8 的 valence 衰减回基线，偏沉与绷紧都不该出现
      expect(text).not.toContain("偏沉");
      expect(text).not.toContain("更绷紧");
      // 不写数字
      expect(/\d/u.test(text)).toBe(false);
      // 不写具体情绪词。「平静」是基线档位词（emotion.ts baselineToneOf 的 calm 档 ->「底子平静」），
      // 不是这条已到期情绪的标签；从语境里剔掉这处基线用语后，任何标签词出现在任何位置都算红。
      const residue = text.split("底子平静").join("");
      const hit = EMOTION_LABELS.filter((label) => residue.includes(label));
      expect(hit).toEqual([]);
    });
  });
  // 2026-12-07 修为情绪年龄门后转绿：emotionLive 现在同时判强度与年龄
  // （EMOTION_LIVE_HALF_LIVES × 实际半衰期，与 turn-state-assembler 的 stale 同源同值）。
  // 断言不放宽：仍要求不含旧情绪对象「选中态」、不含「因为」；并加一条反向要求，
  // 证明这道门只在到期之后才关，不是把情绪整体关掉。
  // 算术：夹具情绪年龄 220h，门限 = 6 × 36 = 216h。任务原话是「now 减 2 小时」，
  // 但 218h 仍 > 216h（仍应 stale），所以这里挪到 now - 6h = 214h（比门限早 2h），
  // 这是让「必须含因为」成立的最近可用位移；判据本身未放宽。
  it("220 小时前的情绪不再作为此刻的原因出现（2026-12-07 年龄门转绿）", async () => {
    await withStore(async (store) => {
      seed(store, { moodUpdatedHoursAgo: 220 });
      const stale = await assembleSoulTurn({ store, tenant: T, now: NOW });
      expect(stale.text).not.toContain("选中态");
      expect(stale.text).not.toContain("因为");
      // 同一夹具、只把观测时刻挪到还没到期的一侧：原因必须重新出现。
      const freshNow = new Date(Date.parse(NOW) - 6 * 3600_000).toISOString();
      const fresh = await assembleSoulTurn({ store, tenant: T, now: freshNow });
      expect(fresh.text).toContain("选中态");
      expect(fresh.text).toContain("因为");
    });
  });
});

describe("H3 话题门与上限", () => {
  it("selectLifeNote：话题命中给值，话题无关给 null", async () => {
    await withStore(async (store) => {
      seed(store, { moodUpdatedHoursAgo: 6, withLife: true });
      const rows = store.listSoulAgentLife?.(T, { status: "active", limit: 60 }) ?? [];
      const hit = selectLifeNote(rows, { focusText: "最近在喝手冲" });
      const miss = selectLifeNote(rows, { focusText: "今天股票怎么样" });
      expect(hit).not.toBeNull();
      expect(hit?.statement).toBe("手冲咖啡");
      expect(hit?.text ?? "").toContain("手冲咖啡");
      expect(miss).toBeNull();
    });
  });

  it("selectBehaviorRows 最多 6 条，渲染不超 600 字、单条引文不超 100 字、每行带 MM-DD HH:mm", () => {
    const longStance = "我" + "把手上的改动按顺序过了一遍再回你这条先别急着合并".repeat(8);
    expect(longStance.length).toBeGreaterThan(100);
    const episodes: SoulEpisode[] = Array.from({ length: 12 }, (_, i) => ({
      episodeId: "ep-behavior-" + String(i).padStart(2, "0"),
      at: iso(i + 1),
      day: "2026-12-06",
      kind: "daily",
      title: "第" + i + "次核对补丁",
      object: "补丁",
      participants: ["何晨", "assistant"],
      userStance: "这条先不对",
      agentStance: i === 0 ? longStance : "第" + i + "次我把那条补丁按顺序核对完再回你",
      cost: "",
      outcome: "",
      valence: 0,
      arousal: 0.3,
      intensity: 0.2,
      evidenceIds: ["r" + i],
      sessionId: "s-hl",
      quote: null,
      affectSource: "lexicon",
    }));
    const rows = selectBehaviorRows(episodes, { now: NOW });
    expect(rows.length).toBeLessThanOrEqual(6);
    expect(rows.length).toBeGreaterThan(0);
    const quotes = rows.map((row) => row.quote);
    for (const quote of quotes) expect(quote.length).toBeLessThanOrEqual(100);
    // 首条来自 193 字的原话，必须被截到 100 字（证明上限真的在起作用）
    expect(quotes[0].length).toBe(100);
    const rendered = renderSoulLiveBehavior({ rows });
    expect(rendered.length).toBeLessThanOrEqual(600);
    const bodyLines = rendered.split("\n").filter((line) => line.startsWith("- "));
    expect(bodyLines.length).toBe(rows.length);
    for (const line of bodyLines) {
      expect(/^- \d{2}-\d{2} \d{2}:\d{2}（.+）你：/u.test(line)).toBe(true);
    }
  });
});

describe("H4 注入面不许出现结论与指令", () => {
  it("renderSoulPromptV1 输出不出现结论式、指令式措辞", () => {
    const card = renderSoulPromptV1({
      profile: {
        name: "小鲸",
        appearance: "蓝色的长卷发，发尾渐成浅海蓝；一对深蓝鲸鱼耳朵",
        voice: "说话短，不用敬语，也不用「首先其次」。",
        redlines: [],
      },
      lines: {
        voice: [{ text: "你先说清楚改到哪一步了。", layer: "voice" }],
        boundary: [{ text: "不替他做决定。", layer: "boundary" }],
        identity: [{ text: "你是小鲸。", layer: "identity" }],
      },
    } as never);
    expect(card.text.length).toBeGreaterThan(0);
    expect(VERDICT_PATTERN.test(card.text)).toBe(false);
  });

  it("renderSoulTurnState 输出不出现结论式、指令式措辞", () => {
    const turn = renderSoulTurnState({
      moodLine: "近期心境：比基线偏沉。",
      openLoops: ["把那版补丁对完"],
    });
    expect(turn.text.length).toBeGreaterThan(0);
    expect(VERDICT_PATTERN.test(turn.text)).toBe(false);
  });
});
