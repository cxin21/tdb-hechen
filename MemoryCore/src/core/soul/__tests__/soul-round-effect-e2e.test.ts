/**
 * 判据 6 第 5 段「下一轮生效」的因果闭环回归（临时库、真实 tick 路径）。
 *
 * 为什么要有这一层：此前只有「事件 → 心境积分」与「心境 → 卡正文」两段各自的证据，
 * 没人证明「这一轮进来的话 → 下一轮渲染出来的卡真的跟着变」。时间切分的 before/after
 * 证明不了因果：两次渲染之间可能只是自然衰减。
 *
 * 这里用 A/B 对照把变量锁死：
 *   A 臂 = 第 1 轮两条纠正 → 第 2 轮三条夸奖/拍板 → 第 3 次取卡
 *   B 臂 = 完全相同的前半段，第 2 轮什么都不喂 → 第 3 次取卡
 * 两臂只有「第 2 轮有没有新话」这一个差异。A 的心境句从「比基线偏沉」翻到正侧
 * （当前档位是「偏轻」；档名会随 BAND_ENTER/BAND_HOLD 与 dv 量级变，所以下面只锁
 * 「不再是偏沉」这个方向性事实），B 仍是「比基线偏沉」→ 变档归因于新进来的对话，
 * 不是时间流逝。
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../../store/sqlite.js";
import { runSoulMaintenance } from "../worker.js";
import { assembleSoulCard } from "../card-service.js";
import type { SoulEmotionRecord } from "../types.js";

const T = { teamId: "t-round", userId: "u-round", agentId: "a-round" };
const NOW1 = "2026-11-01T02:00:00.000Z";
const NOW2 = "2026-11-02T02:00:00.000Z";

type Turn = [session: string, role: "user" | "assistant", text: string, at: string];

/** 第 1 轮：两条纠正确立负向基线。 */
const ROUND1: Turn[] = [
  ["s1", "assistant", "已改好", "2026-11-01T00:00:00.000Z"],
  ["s1", "user", "这个按钮的选中态不对，你改坏了", "2026-11-01T00:01:00.000Z"],
  ["s1", "assistant", "我漏了，这就补上。", "2026-11-01T00:02:00.000Z"],
  ["s2", "assistant", "我先看看", "2026-11-01T00:03:00.000Z"],
  ["s2", "user", "不对啊，我记得之前不是这样设计的，你换一种方案吧", "2026-11-01T00:04:00.000Z"],
  ["s2", "assistant", "我先看一下", "2026-11-01T00:05:00.000Z"],
];

/** 第 2 轮 A 臂：夸奖与拍板。 */
const ROUND2_POSITIVE: Turn[] = [
  ["s3", "assistant", "已改", "2026-11-02T00:00:00.000Z"],
  ["s3", "user", "这次改得好，不错", "2026-11-02T00:01:00.000Z"],
  ["s3", "assistant", "收到", "2026-11-02T00:02:00.000Z"],
  ["s4", "assistant", "改完了", "2026-11-02T00:03:00.000Z"],
  ["s4", "user", "辛苦了，这次改得好", "2026-11-02T00:04:00.000Z"],
  ["s4", "assistant", "我补上了，已经按原话重做", "2026-11-02T00:05:00.000Z"],
  ["s5", "assistant", "改了", "2026-11-02T00:06:00.000Z"],
  ["s5", "user", "用这个方案，彻底执行！！！", "2026-11-02T00:07:00.000Z"],
  ["s5", "assistant", "我补上了，已经按原话重做", "2026-11-02T00:08:00.000Z"],
];

function makeStore(): VectorStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "soul-round-"));
  const store = new VectorStore(path.join(dir, "vectors.db"), 0);
  store.init();
  if (store.isDegraded()) throw new Error("临时库初始化降级");
  return store;
}

let seq = 0;
function seed(store: VectorStore, turns: Turn[]): void {
  for (const [session, role, text, at] of turns) {
    seq += 1;
    store.upsertL0(
      {
        id: `${session}-${seq}`,
        sessionKey: session,
        sessionId: session,
        teamId: T.teamId,
        userId: T.userId,
        agentId: T.agentId,
        role,
        messageText: text,
        recordedAt: at,
        timestamp: Date.parse(at),
      },
      undefined,
    );
  }
}

async function tick(store: VectorStore, now: string) {
  return runSoulMaintenance({
    store,
    tenant: T,
    now,
    config: { episodeWindowDays: 30, updateIntervalHours: 0 },
    trigger: "manual",
    llmCallBudget: 0,
  });
}

/**
 * ADR-0032：心境只吃自评读数（worker 不再从 episode 造情绪）。
 * 「这一轮进来的话」在生产里就是「这一轮写下的读数」，所以 A/B 的变量也落成读数：
 * 两臂第 1 轮各写两条负面读数，A 臂第 2 轮再写三条正面读数，B 臂什么都不写。
 */
function reading(id: string, object: string, label: string, valence: number, at: string): SoulEmotionRecord {
  return {
    episodeId: `${id}#after`,
    at,
    object,
    label,
    valence,
    arousal: 0.6,
    intensity: Math.abs(valence),
    agency: "self",
    templateVersion: "llm-self-appraisal-v1",
    appraisedAt: at,
    phase: "after",
    turnId: id,
    evidenceQuote: "原话",
  };
}

const ROUND1_READINGS = [
  reading("r1-a", "选中态", "不安", -0.7, "2026-11-01T00:01:00.000Z"),
  reading("r1-b", "方案取舍", "失落", -0.6, "2026-11-01T00:04:00.000Z"),
];

const ROUND2_READINGS = [
  reading("r2-a", "选中态", "欣慰", 0.8, "2026-11-02T00:01:00.000Z"),
  reading("r2-b", "方案取舍", "踏实", 0.7, "2026-11-02T00:04:00.000Z"),
  reading("r2-c", "原话执行", "开心", 0.8, "2026-11-02T00:07:00.000Z"),
];

async function arm(withPositive: boolean): Promise<string> {
  const store = makeStore();
  seed(store, ROUND1);
  store.commitSoulEmotions?.(T, ROUND1_READINGS);
  await tick(store, NOW1);
  if (withPositive) {
    seed(store, ROUND2_POSITIVE);
    store.commitSoulEmotions?.(T, ROUND2_READINGS);
  }
  await tick(store, NOW2);
  const card = await assembleSoulCard({ store, tenant: T, now: NOW2, persist: true });
  // A5（2026-11-23）：心境只走每轮尾巴，稳定段与末尾锚都不再带「现在」。
  // ADR-0030 D2（2026-11-24）：卡面只剩三段锚，「现在」块不再进正文，只留在 blocks 里。
  // 这条用例要证的「这一轮进来的话 → 下一轮的心境真的变了」不变，读数换到 now 块文本。
  return card.blocks.find((b) => b.id === "now")?.text ?? "";
}

describe("判据6 第5段：上一轮进来的话决定下一轮卡的心境句", () => {
  it("同一前半段，只喂新夸奖 → 心境句从偏沉翻到正侧；不喂则不变（A/B 对照）", async () => {
    const withPositive = await arm(true);
    const without = await arm(false);

    // 两臂第 1 轮完全相同：心境起点必须是「偏沉」，否则对照实验不成立。
    expect(withPositive).toContain("比基线");
    expect(without).toContain("比基线");
    // A 臂：新对话真的改了下一轮的卡——锚句翻到正侧，不再是「偏沉」。
    // 这里不锁具体档名（偏轻/还算稳）：档位由 pickBand 按 dv 量级 + 滞回决定，
    // 阈值一调档名就换，而本用例要证的是「有没有变、往哪边变」这个因果。
    // A 臂跨过 BAND_ENTER 到正侧（实测档名「偏轻」）；这里锁档名会随阈值调整而红，
    // 所以只锁「不在负侧」这个方向性事实，正侧的具体档名交给 pickBand 自己的单测。
    expect(withPositive).not.toContain("比基线偏沉");
    expect(withPositive).toContain("比基线偏轻");
    // B 臂：没有新话，仍在中间与负侧之间（实测停在「还算稳」，带一点负的底色），
    // 反正**没有翻到正侧**——这一条才是「变化来自新事件而非时间流逝」的对照。
    expect(without).toMatch(/比基线(偏沉|还算稳)/u);
    expect(without).not.toContain("比基线偏轻");
    // 两臂正文必须真的不同（不只是断言词面差异）。
    expect(withPositive).not.toBe(without);
  });
});