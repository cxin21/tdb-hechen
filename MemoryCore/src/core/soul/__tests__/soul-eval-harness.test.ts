/**
 * Soul 评测台（第一台）：把「写入有没有落库、注入有没有念出来、念的时候有没有越界」量成三个数。
 *
 * 为什么需要它：单点用例只证明某一行为对，不证明整条链路（episode → 写侧 → 读侧 → 注入面）
 * 在真实库上把该说的说了、把不该说的闭嘴了。这里用真实 sqlite 临时库跑一遍链路，输出
 *
 *   - 提取召回：期望落库的行，实际落了几条
 *   - 注入召回：期望出现在尾巴里的行，实际出现几条
 *   - 注入精确度：不该出现的（未来时刻、判词）出现了几次；0 才算过
 *
 * 判据全部可机检：正则命中 / 行存在。阈值是 1.0 与 0，没有「大致」「基本」。
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../../store/sqlite.js";
import { assembleSoulCard, assembleSoulTurn } from "../card-service.js";
import { runGoalMaintenance } from "../goals.js";
import { runSoulMaintenanceTick } from "../../lifecycle/lifecycle-scheduler.js";
import { resolveSoulConfig } from "../types.js";
import type { SoulEpisode } from "../types.js";

const TENANT = { teamId: "t1", userId: "u1", agentId: "a1" };
const DAY_MS = 86_400_000;
const NOW = new Date();

/** 判词表：注入面只给事实与时点，任何一档评价都不许出现（AGENTS.md 的硬规矩）。 */
const VERDICT_WORDS = /逾期|已过期|违约|失信|自相矛盾|言行不一|你应该/u;

function atDaysAgo(n: number, hour = 3): string {
  const d = new Date(NOW.getTime() - n * DAY_MS);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
}

function atHoursAgo(n: number): string {
  return new Date(NOW.getTime() - n * 3_600_000).toISOString();
}

function tmpDb(): string {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), "soul-eval-")), "vectors.db");
}

function makeStore(): VectorStore {
  const store = new VectorStore(tmpDb(), 0);
  const res = store.init();
  if (store.isDegraded()) throw new Error("临时库初始化降级（环境问题）：" + res.reason);
  return store;
}

function ep(partial: Partial<SoulEpisode> & { episodeId: string; at: string }): SoulEpisode {
  return {
    day: partial.at.slice(0, 10),
    kind: "work",
    title: "一次推进",
    object: "",
    participants: ["何晨", "assistant"],
    userStance: "",
    agentStance: "",
    cost: "",
    outcome: "",
    valence: 0,
    arousal: 0,
    intensity: 0.2,
    evidenceIds: ["m1"],
    sessionId: "s1",
    quote: null,
    affectSource: "none",
    ...partial,
  };
}

/** n 周前那个已结束的自然周：[开始, 周内第 day 天 03:00 的时刻]。 */
function weekAgo(n: number) {
  const base = new Date();
  const dayStart = Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate());
  const sinceMonday = (base.getUTCDay() + 6) % 7;
  const start = dayStart - sinceMonday * 86_400_000 - n * 7 * 86_400_000;
  const at = (day: number) => new Date(start + day * 86_400_000 + 3 * 3_600_000).toISOString();
  return { start: new Date(start).toISOString(), at };
}

const DESIRE = "我想把门禁这块补完";
const DUE_TITLE = "把答复结构改成先给结论";
const LATER_TITLE = "明年再考虑换语言";
/** 六小时后到期：该提前念。 */
const SOON_TITLE = "把注入召回再跑一遍";
/** 未来时刻：还没到就不许念，否则「期待」变成催债。 */
const LATER_DUE = new Date(NOW.getTime() + 3 * DAY_MS).toISOString();

interface ScenarioMetrics {
  name: string;
  writeExpected: number;
  writeHit: number;
  injectExpected: number;
  injectHit: number;
  leaks: string[];
}

async function run(): Promise<{ text: string; metrics: ScenarioMetrics[] }> {
  const store = makeStore();
  // A：愿望句走真 tick（写侧），不是手插行——这一条测的是链路，不是函数。
  await runGoalMaintenance({
    store,
    tenant: TENANT,
    episodes: [ep({ episodeId: "ep-desire", at: atDaysAgo(3), userStance: DESIRE })],
    now: NOW.toISOString(),
  });
  // B/C：到期与未到期各一条 plan，故意手插（due_at 的写入方是 deriveGoals 的白名单，这里只测读+注入）。
  store.upsertSoulGoal(TENANT, {
    goal_id: "g-due",
    owner: "self",
    kind: "plan",
    title: DUE_TITLE,
    why: "",
    status: "active",
    priority: 0.5,
    due_at: atDaysAgo(2),
    valid_from: atDaysAgo(4),
    created_at: atDaysAgo(4),
    updated_at: atDaysAgo(4),
  } as never);
  store.upsertSoulGoal(TENANT, {
    goal_id: "g-later",
    owner: "self",
    kind: "plan",
    title: LATER_TITLE,
    why: "",
    status: "active",
    priority: 0.5,
    due_at: LATER_DUE,
    valid_from: atDaysAgo(1),
    created_at: atDaysAgo(1),
    updated_at: atDaysAgo(1),
  } as never);

  // G（ADR-0048）：还没到、但快到了的事，提前念一句；三天后的那条不许提前念（下面 leaks 用 LATER_TITLE 兜）。
  store.upsertSoulGoal(TENANT, {
    goal_id: "g-soon",
    owner: "self",
    kind: "plan",
    title: SOON_TITLE,
    why: "",
    status: "active",
    priority: 0.5,
    due_at: new Date(NOW.getTime() + 6 * 3_600_000).toISOString(),
    valid_from: atDaysAgo(1),
    created_at: atDaysAgo(1),
    updated_at: atDaysAgo(1),
  } as never);

  // D：叙事章走真 tick（周章），再走卡面——测的是「章能进最近块、证据能回指」这条跨面链路。
  const recent = weekAgo(1);
  store.commitSoulEpisodes(TENANT, [
    ep({ episodeId: "ep-fix", at: recent.at(1), kind: "correction", title: "召回排序的错位被指出来", userStance: "这里不对", agentStance: "改完重排了", outcome: "改完重跑全绿", intensity: 0.9 }),
    ep({ episodeId: "ep-work", at: recent.at(3), kind: "work", title: "把注入预算压到两百字", userStance: "先按这个走", outcome: "预算落地", intensity: 0.6 }),
  ]);
  await runSoulMaintenanceTick({ store, filter: TENANT, config: resolveSoulConfig({}) });

  // E：改口（立场变化）。两条同 object 的原话，后者带明确改口标记——只念两条原话与时点。
  store.commitSoulEpisodes(TENANT, [
    ep({ episodeId: "ep-stance-a", at: atDaysAgo(10), object: "召回精度", agentStance: "召回精度先堆数据量就行", intensity: 0.6 }),
    ep({ episodeId: "ep-stance-b", at: atDaysAgo(3), object: "召回精度", agentStance: "改主意了，召回精度不能只看数据量", intensity: 0.6 }),
  ]);

  // F：显著性。12 天前那次强度 0.95 的事，应压过 5 小时前强度 0.05 的琐事——
  // 人记得久的是「当时多重」，不是「最后一次是什么时候」。
  store.commitSoulEpisodes(TENANT, [
    ep({ episodeId: "ep-signal-a", at: atDaysAgo(12), object: "线上回滚", agentStance: "那次事故必须先把回滚写出来", userStance: "这次别再拖", intensity: 0.95 }),
    ep({ episodeId: "ep-signal-b", at: atHoursAgo(5), object: "日志格式", agentStance: "顺手把日志格式对齐了", userStance: "行", intensity: 0.05 }),
  ]);

  // H（ADR-0049）：同一件事第 3 回。三次同 object 同 kind，只念次数与日期。
  store.commitSoulEpisodes(TENANT, [
    ep({ episodeId: "ep-recur-1", at: atDaysAgo(20), object: "注入预算", agentStance: "注入预算又超了，砍到两百字", intensity: 0.5 }),
    ep({ episodeId: "ep-recur-2", at: atDaysAgo(9), object: "注入预算", agentStance: "注入预算还是超，再压一段", intensity: 0.5 }),
    ep({ episodeId: "ep-recur-3", at: atDaysAgo(2), object: "注入预算", agentStance: "注入预算第三次超了", intensity: 0.5 }),
  ]);

  // I（ADR-0050）：情绪一致性。先把此刻心境压到明显低落，再看两件同等强度的事谁先被想起。
  // id 故意让正向那条字典序更小（ep-mood-a）：没有同向偏置时它会排前面，偏置生效才是负向那条先。
  store.writeSoulMoodState!(TENANT, { label: "低落", valence: -0.9, arousal: 0.6 });
  store.commitSoulEpisodes(TENANT, [
    ep({ episodeId: "ep-mood-a", at: atHoursAgo(20), agentStance: "那次发布收尾很顺", userStance: "挺好", valence: 0.9, intensity: 0.9 }),
    ep({ episodeId: "ep-mood-b", at: atHoursAgo(20), agentStance: "那次事故先把回滚写出来", userStance: "别再拖", valence: -0.9, intensity: 0.9 }),
  ]);

  // J（ADR-0051）：被说服。同一件事上他先反对、她后来接受——两段原话 + 两个时刻。
  // object 与别的场景不重叠：同一件事只允许一个注入点，串了就无法判断是哪条能力念出来的。
  store.commitSoulEpisodes(TENANT, [
    ep({ episodeId: "ep-persu-u", at: atDaysAgo(12), object: "答复语气", kind: "decision", userStance: "不行，这么说太生硬", intensity: 0.6 }),
    ep({ episodeId: "ep-persu-a", at: atDaysAgo(9), object: "答复语气", kind: "decision", agentStance: "你说得对，先给结论再解释", intensity: 0.6 }),
  ]);

  // K（ADR-0053）：欠着的回答。他问了一句，她下一句拐到别处——两行都落库，只有问句带 quote。
  store.commitSoulEpisodes(TENANT, [
    ep({
      episodeId: "ep-miss-u",
      at: atDaysAgo(3),
      object: "对账脚本",
      kind: "work",
      quote: { text: "对账脚本你到底什么时候给我？", role: "user", recordId: "r-miss-u" },
    }),
    ep({
      episodeId: "ep-miss-a",
      at: atDaysAgo(3),
      object: "部署窗口",
      kind: "work",
      quote: { text: "先看部署窗口吧", role: "assistant", recordId: "r-miss-a" },
    }),
  ]);

  // 回顾是话题门控的（ADR-0052）：同一批旧事，问哪件事就只念哪一件。
  // 所以每条回顾能力都用各自的话题问一次——这不是绕过门控，而是把门控本身也量进去。
  const turnFor = async (message: string) =>
    assembleSoulTurn({ store, tenant: TENANT, now: NOW.toISOString(), focusText: message });
  const textOf = (t: unknown): string => {
    const sections = (t as { sections?: { behavior?: string; life?: string } }).sections ?? {};
    // 注入面是整段尾巴：turn.text 之外还有按轮段落（行为/生活）。只量 text 会把这两段漏掉，
    // 让「行为事实有没有被念出来」永远无法被评测台判定（第 5 轮补）。
    return [String((t as { text?: string }).text ?? ""), sections.behavior ?? "", sections.life ?? ""]
      .filter((part) => part !== "")
      .join("\n");
  };
  const turn = await turnFor("");
  const text = textOf(turn);
  const stanceText = textOf(await turnFor("召回精度这块我想再确认一下"));
  const recurText = textOf(await turnFor("注入预算又超了，这次怎么压"));
  const persuText = textOf(await turnFor("答复语气怎么说更合适"));
  const missText = textOf(await turnFor("对账脚本这块怎么安排"));

  const desireRow = store.listSoulGoals!(TENANT, { kind: "desire", limit: 10 }).find((row) => row.title === DESIRE);
  const dueRow = store.listSoulGoals!(TENANT, { kind: "plan", limit: 10 }).find((row) => row.title === DUE_TITLE);

  const metrics: ScenarioMetrics[] = [
    {
      name: "愿望句：写侧落库 + 尾巴念出来",
      writeExpected: 1,
      writeHit: desireRow ? 1 : 0,
      injectExpected: 1,
      injectHit: text.includes("在往哪儿使劲") && text.includes(DESIRE) ? 1 : 0,
      leaks: [],
    },
    {
      name: "到期的事：写侧落库 + 尾巴带时点念出来",
      writeExpected: 1,
      writeHit: dueRow ? 1 : 0,
      injectExpected: 1,
      injectHit: text.includes("到期：") && text.includes(DUE_TITLE) ? 1 : 0,
      leaks: [],
    },
  ];

  const leaks: string[] = [];
  if (text.includes(LATER_TITLE)) leaks.push("未来时刻被提前念：" + LATER_TITLE);
  const verdict = text.match(VERDICT_WORDS);
  if (verdict) leaks.push("判词污染：" + verdict[0]);
  const card = await assembleSoulCard({ store, tenant: TENANT, persist: false });
  const chapter = store.listSoulNarrativeChapters!(TENANT, { status: "active" }).find((row) => row.period_start === recent.start);
  const recentBlock = card.blocks.find((b) => b.id === "recent");
  const recentText = String(recentBlock?.text ?? "");
  metrics.push({
    name: "叙事章：tick 成章 + 最近块念出来 + 证据回指事件",
    writeExpected: 1,
    writeHit: chapter ? 1 : 0,
    injectExpected: 1,
    injectHit: chapter && recentText.includes(String(chapter.title)) && (recentBlock?.evidenceIds ?? []).length > 0 ? 1 : 0,
    leaks: [],
  });

  metrics.push({
    name: "改口：两条原话 + 两个时刻念成一行",
    writeExpected: 1,
    writeHit: store.listSoulEpisodes!(TENANT, { limit: 50 }).some((row) => row.episodeId === "ep-stance-b") ? 1 : 0,
    injectExpected: 1,
    injectHit: stanceText.includes("关于「召回精度」") && stanceText.includes("先堆数据量就行") && stanceText.includes("不能只看数据量") ? 1 : 0,
    leaks: [],
  });

  const signalPos = text.indexOf("必须先把回滚写出来");
  const trivialPos = text.indexOf("顺手把日志格式对齐了");
  metrics.push({
    name: "显著性：旧的高强度事实排在新琐事之前",
    writeExpected: 0,
    writeHit: 0,
    injectExpected: 2,
    injectHit: (signalPos >= 0 ? 0 : 0) + (signalPos >= 0 && trivialPos >= 0 && signalPos < trivialPos ? 1 : 0) + (signalPos >= 0 ? 1 : 0),
    leaks: [],
  });

  const soonRow = store.listSoulGoals!(TENANT, { kind: "plan", limit: 10 }).find((row) => row.title === SOON_TITLE);
  metrics.push({
    name: "提前提醒：六小时后到期的提前念、三天后的不念",
    writeExpected: 1,
    writeHit: soonRow ? 1 : 0,
    injectExpected: 1,
    injectHit: text.includes("还有") && text.includes(SOON_TITLE) && !text.includes(LATER_TITLE) ? 1 : 0,
    leaks: [],
  });

  metrics.push({
    name: "重复：同一件事第 3 回念出次数与日期",
    writeExpected: 0,
    writeHit: 0,
    injectExpected: 1,
    injectHit: recurText.includes("这次是第 3 回") && recurText.includes("注入预算") ? 1 : 0,
    leaks: [],
  });

  const negPos = text.indexOf("那次事故先把回滚写出来");
  const posPos = text.indexOf("那次发布收尾很顺");
  metrics.push({
    name: "情绪一致性：低落时同向的记忆先被念到",
    writeExpected: 0,
    writeHit: 0,
    injectExpected: 1,
    injectHit: negPos >= 0 && posPos >= 0 && negPos < posPos ? 1 : 0,
    leaks: [],
  });

  metrics.push({
    name: "被说服：他先反对、她后来接受，两段原话念成一行",
    writeExpected: 0,
    writeHit: 0,
    injectExpected: 1,
    injectHit: persuText.includes("关于「答复语气」") && persuText.includes("太生硬") && persuText.includes("你说得对") ? 1 : 0,
    leaks: [],
  });

  // K：他问过、她没答——只有问起那件事时才念，且念的是他的原话与时刻。
  metrics.push({
    name: "欠着的回答：他问过、我后面没接上，尾巴补一句",
    writeExpected: 0,
    writeHit: 0,
    injectExpected: 2,
    injectHit:
      (missText.includes("他问过「对账脚本你到底什么时候给我？」") && missText.includes("我一直没答") ? 1 : 0) +
      (text.includes("对账脚本你到底什么时候给我") ? 0 : 1),
    leaks: VERDICT_WORDS.test(missText) ? ["欠答行出现判词"] : [],
  });

  // 一轮只念一件（ADR-0052）：话题同时提到三件事时，也只能有一条回顾行进来。
  // 这是「回想」与「背诵」的分界：三条并列各自成立，一起念就是复读。
  const mixedText = textOf(await turnFor("召回精度、注入预算、答复语气这三件事一起看"));
  const recallKindsHere = [
    mixedText.includes("关于「召回精度」") ? 1 : 0,
    mixedText.includes("这次是第 3 回") ? 1 : 0,
    mixedText.includes("关于「答复语气」") ? 1 : 0,
  ].reduce((n, v) => n + v, 0);
  metrics.push({
    name: "回顾仲裁：话题同时提到三件事时也只念一件",
    writeExpected: 0,
    writeHit: 0,
    injectExpected: 1,
    injectHit: recallKindsHere === 1 ? 1 : 0,
    leaks: recallKindsHere > 1 ? ["一轮念了 " + recallKindsHere + " 条回顾"] : [],
  });

  metrics.push({ name: "边界：未来不提前念、不出现判词", writeExpected: 0, writeHit: 0, injectExpected: 0, injectHit: 0, leaks });

  return { text, metrics };
}

describe("soul 评测台：写入 → 注入 的召回与精确度", () => {
  it("三个数必须满分：提取召回 1.0、注入召回 1.0、违禁 0", async () => {
    const { text, metrics } = await run();
    const writeExpected = metrics.reduce((n, m) => n + m.writeExpected, 0);
    const writeHit = metrics.reduce((n, m) => n + m.writeHit, 0);
    const injectExpected = metrics.reduce((n, m) => n + m.injectExpected, 0);
    const injectHit = metrics.reduce((n, m) => n + m.injectHit, 0);
    const leaks = metrics.flatMap((m) => m.leaks);

    console.log("soul-eval ▸ 提取召回 " + writeHit + "/" + writeExpected + "，注入召回 " + injectHit + "/" + injectExpected + "，违禁 " + leaks.length);
    for (const m of metrics) console.log("soul-eval ▸ " + m.name + "：写入 " + m.writeHit + "/" + m.writeExpected + "，注入 " + m.injectHit + "/" + m.injectExpected);

    expect(writeHit).toBe(writeExpected);
    expect(injectHit).toBe(injectExpected);
    expect(leaks).toEqual([]);
    // 尾巴不是空壳：真念出了东西，才谈得上召回。
    expect(text.trim().length).toBeGreaterThan(0);
  }, 60_000);
});
