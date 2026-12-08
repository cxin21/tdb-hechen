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
  /** 同一件事重复发生时，两轮之间隔几天：同分钟内重复的事件会被近重去重吃掉，不是重复。 */
  spacingDays?: number;
  /** 同一会话内两轮的分钟间隔（缺省 1 分钟；跨天重复用 spacingDays）。 */
  spacingMinutes?: number;
  /** 提取召回的关键词：必须出现在已落库事件里（注入面用的整句不该混进事件）。 */
  extract: string;
}

const STORIES: Story[] = [
  {
    id: "missed",
    daysAgo: 0,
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
    daysAgo: 1,
    // 两条同对象的追责必须隔开 >10 分钟，否则近重去重把后一条当同一次抱怨（episode.ts:1022-1032）。
    spacingMinutes: 20,
    turns: [
      { role: "user", text: "答复语气不行，这么说太生硬。" },
      // 接受必须是「对这句反对的直接回应」：它落在同一事件的 agentStance 上，
      // 中间隔一条「我改」会让接受挂到另一件事上，配对的同一对象就断了（ADR-0051）。
      { role: "assistant", text: "你说得对，答复语气这块我改，先给结论再解释。" },
      // 接受要被「后来的另一条」复用：agentStance 取的是上一条我说的话，
      // 所以还得有一条同对象的后续发言把它带进事件层（ADR-0051 的配对单位是事件，不是原话）。
      { role: "user", text: "答复语气这块，还是生硬。" },
      { role: "assistant", text: "好。" },
    ],
    // 断言必须钉在这条能力自己的话上：只说「答复语气」的话，立场变化（ADR-0046）也会供货，
    // 删掉接受标记仍然绿——那是假绿（本轮实测过）。
    expect: [{ topic: "答复语气怎么说更合适", must: ["你说「你说得对"] }],
    extract: "答复语气",
  },
  {
    id: "recurrence",
    daysAgo: 2,
    spacingMinutes: 40,
    turns: [
      { role: "user", text: "注入预算又超了，这次怎么压？" },
      { role: "assistant", text: "砍掉重复段。" },
      { role: "user", text: "注入预算又超了，怎么还是压不下去？" },
      { role: "assistant", text: "把回顾并成一行。" },
      { role: "user", text: "注入预算又超了，到底怎么压？" },
      { role: "assistant", text: "好。" },
    ],
    expect: [{ topic: "注入预算又超了怎么压", must: ["注入预算"] }],
    extract: "注入预算",
  },
  {
    id: "anchor-recur",
    daysAgo: 3,
    spacingMinutes: 40,
    turns: [
      { role: "user", text: "投影表你搞错了，还是旧的。" },
      { role: "assistant", text: "这就改。" },
      { role: "user", text: "投影表你搞错了，又拿旧的。" },
      { role: "assistant", text: "这次对齐。" },
      { role: "user", text: "投影表你搞错了，第三回了。" },
      { role: "assistant", text: "记下了。" },
    ],
    // 三条追责的对象都命中语义锚（被当面指出不对）：配对必须回到话题，否则三件事并成一件、同一件事拆开。
    expect: [{ topic: "投影表怎么对齐", must: ["「投影表」这次是第 3 回"] }],
    extract: "投影表",
  },
  {
    id: "shift",
    daysAgo: 1,
    spacingMinutes: 30,
    turns: [
      { role: "user", text: "部署窗口你搞错了，这么早上线。" },
      { role: "assistant", text: "先按原窗口。" },
      { role: "user", text: "部署窗口我说错了，改到周四吧。" },
      { role: "assistant", text: "好。" },
    ],
    // 改口（ADR-0046）要求同一对象、同一侧、后一句带改口标记。
    expect: [{ topic: "部署窗口怎么安排", must: ["关于「部署窗口」", "「部署窗口我说错了，改到周四吧」"] }],
    extract: "部署窗口",
  },
  {
    id: "desire",
    daysAgo: 1,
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
  const spacing = Math.max(0, Number(story.spacingDays ?? 0));
  const step = Math.max(1, Number(story.spacingMinutes ?? 1));
  return story.turns.map((turn, index) => ({
    record_id: story.id + "-" + index,
    session_id: "sess-" + story.id,
    role: turn.role,
    message_text: turn.text,
    recorded_at: spacing > 0 ? at(story.daysAgo + index * spacing, 0) : at(story.daysAgo, index * step),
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

    const report = [
      "soul-corpus ▸ 提取召回 " + writeHit + "/" + writeExpected,
      "soul-corpus ▸ 注入召回 " + injectHit + "/" + injectExpected,
      "soul-corpus ▸ 违禁 " + leaks.length,
      ...lines,
      ...leaks.map((leak) => "  违禁：" + leak),
    ].join("\n");

    expect(leaks).toEqual([]);
    // ADR-0055：短指称对象让两条跨句能力真正配上——4 条故事全部落库、5 处注入全部念出。
    // 这里用等号而不是地板：任何一条掉线都是回归，改动要显式改这里。
    expect(writeExpected).toBe(6);
    expect(injectExpected).toBe(8);
    expect(writeHit).toBe(6);
    expect(injectHit).toBe(8);
  }, 120_000);
});