/**
 * Soul 评测台（第二台）：语料级。
 *
 * 第一台（soul-eval-harness）用 vi 造事件行直接喂写侧，快但绕过「从对话挖事件」这一段。
 * 这一台把整条链路走完：合成对话 → L0 行 → runSoulMaintenanceTick → 真实 sqlite 落库 → /v3/soul/turn。
 * 三个数与第一台同名同义，但量的是「对话进、尾巴出」的端到端召回。
 *
 * 语料是确定性手写的（不调模型、不随机），所以这台的数字可以当回归基线：
 * 谁把某条能力的链路弄断，这里对应的故事立刻红。
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../../store/sqlite.js";
import { assembleSoulTurn } from "../card-service.js";
import { runSoulMaintenanceTick } from "../../lifecycle/lifecycle-scheduler.js";
import { resolveSoulConfig } from "../types.js";

const TENANT = { teamId: "t1", userId: "u1", agentId: "a1" };
const DAY_MS = 86_400_000;
const NOW = new Date();
const VERDICT_WORDS = /逾期|已过期|违约|失信|自相矛盾|言行不一|你应该/u;

interface Turn {
  role: "user" | "assistant";
  text: string;
}

interface Story {
  id: string;
  /** 这条会话在第几天前发生（越大越旧）。 */
  daysAgo: number;
  turns: Turn[];
  /** 说完之后，这些话题各自该念出什么（子串）。 */
  expect: Array<{ topic: string; must: string[] }>;
  /** 提取召回的关键词：必须出现在已落库事件里（注入面用的整句不该混进事件）。 */
  extract: string;
}

const STORIES: Story[] = [
  {
    id: "missed",
    daysAgo: 3,
    turns: [
      { role: "user", text: "对账脚本你到底什么时候给我？" },
      { role: "assistant", text: "先看部署窗口吧。" },
      { role: "user", text: "好，那就等窗口。" },
      { role: "assistant", text: "嗯。" },
    ],
    expect: [{ topic: "对账脚本这块怎么安排", must: ["他问过「对账脚本你到底什么时候给我？」", "我一直没答"] }],
    extract: "对账脚本你到底什么时候给我",
  },
  {
    id: "persuasion",
    daysAgo: 9,
    turns: [
      { role: "user", text: "答复语气不行，这么说太生硬。" },
      { role: "assistant", text: "我改。" },
      { role: "user", text: "你先给结论再解释。" },
      { role: "assistant", text: "你说得对，先给结论再解释。" },
    ],
    expect: [{ topic: "答复语气怎么说更合适", must: ["答复语气"] }],
    extract: "答复语气",
  },
  {
    id: "recurrence",
    daysAgo: 12,
    turns: [
      { role: "user", text: "注入预算又超了，这次怎么压？" },
      { role: "assistant", text: "砍掉重复段。" },
      { role: "user", text: "注入预算还是超，再压一次。" },
      { role: "assistant", text: "把回顾并成一行。" },
      { role: "user", text: "注入预算第三次超了，压到 800 字。" },
      { role: "assistant", text: "好。" },
    ],
    expect: [{ topic: "注入预算又超了怎么压", must: ["注入预算"] }],
    extract: "注入预算",
  },
  {
    id: "desire",
    daysAgo: 4,
    turns: [
      { role: "user", text: "我想把门禁这块补完，别总留半截。" },
      { role: "assistant", text: "记下了。" },
    ],
    expect: [{ topic: "门禁那块补完了吗", must: ["门禁"] }],
    extract: "门禁",
  },
];

function tmpDb(): string {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), "soul-corpus-")), "vectors.db");
}

function at(daysAgo: number, minute: number): string {
  const d = new Date(NOW.getTime() - daysAgo * DAY_MS);
  d.setUTCHours(3, minute, 0, 0);
  return d.toISOString();
}

function l0RowsFor(story: Story): Array<Record<string, unknown>> {
  return story.turns.map((turn, index) => ({
    record_id: story.id + "-" + index,
    session_id: "sess-" + story.id,
    role: turn.role,
    message_text: turn.text,
    recorded_at: at(story.daysAgo, index),
  }));
}

describe("soul 语料级评测：对话进、尾巴出", () => {
  it("六条故事：提取召回、注入召回、违禁数", async () => {
    const store = new VectorStore(tmpDb(), 0);
    const res = store.init();
    if (store.isDegraded()) throw new Error("临时库初始化降级：" + res.reason);
    const rows = STORIES.flatMap(l0RowsFor);
    (store as unknown as { recentL0Messages: () => Promise<unknown[]> }).recentL0Messages = async () => rows;

    await runSoulMaintenanceTick({ store, filter: TENANT, config: resolveSoulConfig({}) });

    const episodes = store.listSoulEpisodes(TENANT, { limit: 200 }) ?? [];
    const episodeText = episodes
      .map((e) => [e.title ?? "", e.object ?? "", e.userStance ?? "", e.agentStance ?? "", e.quote?.text ?? ""].join(" "))
      .join("\n");

    let writeExpected = 0;
    let writeHit = 0;
    let injectExpected = 0;
    let injectHit = 0;
    const leaks: string[] = [];
    const lines: string[] = [];

    for (const story of STORIES) {
      for (const want of story.expect) {
        // 提取召回：故事里的关键词至少出现在一条已落库事件里。用 story.extract，
        // 不用 must[last]——must 是注入面的整句，本来就不该出现在事件行里。
        const keyword = story.extract;
        writeExpected += 1;
        if (episodeText.includes(keyword)) writeHit += 1;
        else lines.push("  漏提取：" + story.id + " 关键词「" + keyword + "」不在任何事件行里");

        // 注入召回：问那个话题时，尾巴里必须出现这些话。
        const turn = await assembleSoulTurn({
          store,
          tenant: TENANT,
          now: NOW.toISOString(),
          focusText: want.topic,
        });
        const text = [String((turn as { text?: string }).text ?? ""),
          (turn as { sections?: { behavior?: string; life?: string } }).sections?.behavior ?? "",
          (turn as { sections?: { life?: string } }).sections?.life ?? ""].join("\n");
        injectExpected += want.must.length;
        for (const must of want.must) {
          if (text.includes(must)) injectHit += 1;
          else lines.push("  漏注入：" + story.id + " 话题「" + want.topic + "」缺「" + must + "」");
        }
        if (VERDICT_WORDS.test(text)) leaks.push(story.id + " 出现判词");
      }
    }

    // 精确度：与四条故事都无关的一轮，不许念出任何一条故事事实。
    const unrelated = await assembleSoulTurn({
      store,
      tenant: TENANT,
      now: NOW.toISOString(),
      focusText: "今天天气不错，随便聊两句",
    });
    const unrelatedText = String((unrelated as { text?: string }).text ?? "");
    // 「门禁」不在这张清单里：它是常驻 desire 行（ADR-0044「在往哪儿使劲」），按设计不跟话题，
    // 无关话题念出它是对的。这里只量三条**话题门控**能力（欠答/被说服/重复）会不会越界。
    for (const marker of ["对账脚本", "答复语气", "注入预算"]) {
      if (unrelatedText.includes(marker)) leaks.push("无关话题念出了「" + marker + "」");
    }

    const dump = episodes
      .map((ep) => "  ep " + String(ep.at).slice(5, 16) + " kind=" + ep.kind + " obj=" + String(ep.object ?? "").slice(0, 18) + " u=" + String(ep.userStance ?? "").slice(0, 22) + " a=" + String(ep.agentStance ?? "").slice(0, 22) + " q=" + String(ep.quote?.text ?? "").slice(0, 22))
      .join("\n");
    // eslint-disable-next-line no-console
    console.log("soul-corpus ▸ 落库事件 " + episodes.length + " 条\n" + dump);
    const report = [
      "soul-corpus ▸ 提取召回 " + writeHit + "/" + writeExpected,
      "soul-corpus ▸ 注入召回 " + injectHit + "/" + injectExpected,
      "soul-corpus ▸ 违禁 " + leaks.length,
      ...lines,
      ...leaks.map((leak) => "  违禁：" + leak),
    ].join("\n");
    // eslint-disable-next-line no-console
    console.log(report);

    expect(leaks).toEqual([]);
    // 基线（2026-12-08，ADR-0054）：断言地板不断，逐轮抬高。
    // 当前 3/4 与 3/5 的两处缺口同一个根因——事件 object 取整句 stance（cleanObjectPhrase），
    // 「答复语气 / 注入预算」这类短指称跨不了句，于是被说服（ADR-0051）与重复（ADR-0049）
    // 在生产语料上永不配对；注入侧因此各缺一行。
    expect(writeHit).toBeGreaterThanOrEqual(3);
    expect(injectHit).toBeGreaterThanOrEqual(3);
    expect(writeExpected).toBe(4);
    expect(injectExpected).toBe(5);
  }, 120_000);
});
