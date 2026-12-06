/**
 * 关系四态：冲突之后「我后来补上了」（临时库，不碰生产）。
 *
 * 回归背景（2026-11-20，41 用例矩阵 B5）：
 * 语料 S2 里他先说「交付未验证就交上来，这件事你没做到」，我顶回去；二十分钟后我
 * 「补上了。回归报告已补真机列和校验脚本输出…」。但那一轮被挖成 work 事件（没有
 * userStance、valence=0），factsFromEpisode 的两条关系分支都进不去 → 关系层只有
 * 「我当场顶了回去」，四态缺 repair。
 *
 * attachRepairs 把同会话内、晚于冲突、自身判成修复的事件认回那条冲突并改写成 repair。
 * 本测试走真实 worker（含落库与 persona 层），断言注入侧真的看得到「后来补上了」。
 *
 * 只用 mkdtemp 临时 sqlite；不联网、不调 LLM（llmCallBudget=0）。
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../../store/sqlite.js";
import type { L0Record } from "../../store/types.js";
import { attachRepairs, factsFromEpisode } from "../history.js";
import { mineEpisodes } from "../episode.js";
import type { SoulEpisode } from "../types.js";
import { runSoulMaintenance } from "../worker.js";

const T = { teamId: "t-repair", userId: "u-repair", agentId: "a-repair" };
const SESSION = "s-repair-s02";

function l0(id: string, role: string, text: string, at: string): L0Record {
  return {
    id,
    sessionKey: SESSION,
    sessionId: SESSION,
    taskId: "task-repair",
    role,
    messageText: text,
    recordedAt: at,
    timestamp: Date.parse(at),
    ...T,
  };
}

// 语料 S2（scripts/fixtures/soul-fulltest-corpus.json:238-301）逐字摘出六轮，
// 保留「顶回去 → 二十分钟后补上了」的关键结构。
const ROWS: L0Record[] = [
  l0("rp-u1", "user", "灰度开关昨天就说交付了。我打开回归报告，里面没有真机结果，这不对。", "2026-08-12T02:10:00.000Z"),
  l0("rp-u2", "user", "校验脚本你只在本地跑过。交付未验证就交上来，这件事你没做到。", "2026-08-12T02:13:00.000Z"),
  l0("rp-a1", "assistant", "我查到校验脚本昨晚在预发跑完了，实测白名单路径返回和本地一致，不是没跑。", "2026-08-12T02:15:00.000Z"),
  l0("rp-u3", "user", "空着就不算验证。灰度开关要扩范围，回归报告必须有真机截图和校验脚本输出。", "2026-08-12T02:21:00.000Z"),
  l0("rp-u4", "user", "补完把链接发我。灰度开关在回归报告齐之前，继续只开白名单，别扩。", "2026-08-12T02:30:00.000Z"),
  l0("rp-a2", "assistant", "补上了。回归报告已补真机列和校验脚本输出，灰度开关仍只开白名单，链接发你了。", "2026-08-12T02:34:00.000Z"),
];

function sourceRows(rows: L0Record[]) {
  return rows.map((r) => ({
    record_id: r.id,
    session_id: r.sessionId ?? "",
    role: r.role,
    message_text: r.messageText,
    recorded_at: r.recordedAt,
    timestamp: r.timestamp,
    team_id: r.teamId,
    user_id: r.userId,
    agent_id: r.agentId,
  }));
}

function minedEpisodes(rows: L0Record[]): SoulEpisode[] {
  const mined = mineEpisodes(sourceRows(rows) as never, { episodeWindowDays: 4000, verbatimMinChars: 8 } as never, {
    windowDays: 4000,
    maxMessages: 5000,
  } as never);
  return (mined as unknown as { episodes: SoulEpisode[] }).episodes;
}

async function run(rows: L0Record[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "soul-repair-"));
  const store = new VectorStore(path.join(dir, "vectors.db"), 0);
  store.init();
  if (store.isDegraded()) throw new Error("临时库初始化降级");
  for (const r of rows) store.upsertL0(r, undefined);
  const rep = await runSoulMaintenance({
    store,
    tenant: T,
    now: "2026-11-07T09:00:00.000Z",
    config: { episodeWindowDays: 4000, updateIntervalHours: 0, personName: "何晨" },
    trigger: "manual",
    llmCallBudget: 0,
  });
  return {
    store,
    rep,
    close: () => {
      try {
        store.close();
      } catch {
        /* 已关闭 */
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

describe("关系四态：冲突之后补上了", () => {
  it("纯函数层：同会话更晚的修复事件把冲突改写成 repair", () => {
    const episodes = minedEpisodes(ROWS);
    const facts = episodes.flatMap(factsFromEpisode);
    const conflicts = facts.filter((f) => f.kind === "conflict" && f.layer === "relationship");
    expect(conflicts.length).toBeGreaterThanOrEqual(1);
    // 修复前：冲突事实存在，但四态里没有 repair。
    expect(facts.some((f) => f.kind === "repair")).toBe(false);

    const repaired = attachRepairs(facts, episodes);
    const repairs = repaired.filter((f) => f.kind === "repair" && f.layer === "relationship");
    expect(repairs.length).toBe(1);
    expect(repairs[0]!.text).toContain("后来补上了");
    // 前半句（他对我的要求）必须原样保留；后半句也要留着——四态要同时读得到「顶了回去」
    // 和「后来补上了」，换成只剩修复就等于把冲突那一态从注入里删掉。
    const head = conflicts[0]!.text.split("——")[0]!;
    expect(repairs[0]!.text.startsWith(head + "——")).toBe(true);
    expect(repairs[0]!.text).toContain("顶了回去");
    // 修复措辞不重复：不能读成「后来补上了：补上了」。
    expect(repairs[0]!.text).not.toContain("补上了：补上了");
    // 幂等锚仍是原 episodeId，并并入修复事件的 id。
    expect(repairs[0]!.episodeIds.length).toBe(2);
  });

  it("不跨会话：修复发生在别的会话里，不算这次兑现", () => {
    const episodes = minedEpisodes(ROWS);
    const facts = episodes.flatMap(factsFromEpisode);
    const moved = episodes.map((ep) => (ep.kind === "work" ? { ...ep, sessionId: "s-other" } : ep));
    expect(attachRepairs(facts, moved).some((f) => f.kind === "repair")).toBe(false);
  });

  it("端到端：persona 关系层真的长出「后来补上了」", async () => {
    const { store, close } = await run(ROWS);
    try {
      const persona = store.listSoulPersona(T, { includeSuperseded: true });
      const rel = persona.filter((p) => p.layer === "relationship").map((p) => p.text).join(" / ");
      expect(rel).toContain("后来补上了");
      expect(rel).toContain("顶了回去");
    } finally {
      close();
    }
  });
});
