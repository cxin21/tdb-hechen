/**
 * 未完的事（openLoops）的时效：活跃窗内的照旧念，超窗的不主动提，被问起才补一条。
 *
 * 病灶：旧实现 `listSoulPromises({ status: "open", limit: 3 })` 无任何时效判据，
 * 一条永不关闭的承诺会长期占着尾三位，把新的未完事挤出去。
 * 这里从 assembleSoulTurn 这一层证「注入面看到了什么」，不只看纯函数，因为
 * 尾巴还会经 renderSoulTurnState 再截一次（OPEN_LOOPS_MAX）。
 *
 * 另证一条边界：时效只改这一轮尾巴，库里状态一个字节都不动。
 */
import { describe, expect, it } from "vitest";
import { assembleSoulTurn, OPEN_LOOP_ACTIVE_DAYS } from "../card-service.js";
import { OPEN_LOOPS_MAX } from "../traits.js";
import type { CoreTenant, SoulPromiseRecord } from "../../store/types.js";

const TENANT: CoreTenant = { teamId: "t-ol", userId: "u-ol", agentId: "a-ol" };
const NOW = "2026-12-07T12:00:00.000Z";
const DAY = 86400000;

function daysAgo(n: number): string {
  return new Date(Date.parse(NOW) - n * DAY).toISOString();
}

/** 造一行承诺；updatedAt 传 undefined 时按「字段缺失」落到行上。 */
function row(partial: {
  content: string;
  updatedAt?: string | undefined;
  createdAt?: string | undefined;
}): SoulPromiseRecord {
  const out: Record<string, unknown> = {
    promiseId: "p-" + partial.content.slice(0, 6),
    content: partial.content,
    status: "open",
    source: "episode",
    refKey: "",
  };
  if (partial.createdAt !== undefined) out.createdAt = partial.createdAt;
  if (partial.updatedAt !== undefined) out.updatedAt = partial.updatedAt;
  return out as unknown as SoulPromiseRecord;
}

function storeOf(rows: SoulPromiseRecord[], opts: { failFirst?: boolean } = {}) {
  let calls = 0;
  const seen: Array<number | undefined> = [];
  const writes: string[] = [];
  const store = {
    readSoulState: async () => ({
      valence: 0,
      arousal: 0.3,
      baselineValence: 0,
      baselineArousal: 0.3,
      sampleCount: 0,
      updatedAt: NOW,
    }),
    listSoulPromises: async (_tenant: CoreTenant, q?: { status?: string; limit?: number }) => {
      calls += 1;
      seen.push(q?.limit);
      if (opts.failFirst === true && calls === 1) throw new Error("sqlite busy");
      const limit = Number.isFinite(q?.limit) ? Number(q?.limit) : rows.length;
      return rows.slice(0, limit);
    },
    // 任何写承诺的动作都不该发生；被调到这里就是越界。
    writeSoulPromise: async () => {
      writes.push("writeSoulPromise");
    },
    updateSoulPromise: async () => {
      writes.push("updateSoulPromise");
    },
  };
  return { store, seen, writes, calls: () => calls };
}

async function turnOf(rows: SoulPromiseRecord[], focusText?: string, opts: { failFirst?: boolean } = {}) {
  const { store, seen, writes } = storeOf(rows, opts);
  const turn = await assembleSoulTurn({
    store,
    tenant: TENANT,
    now: NOW,
    ...(focusText === undefined ? {} : { focusText }),
  });
  return { turn, seen, writes };
}

describe("未完的事：14 天活跃窗", () => {
  it("14 天内的承诺正常出现在尾巴里", async () => {
    const { turn } = await turnOf([
      row({ content: "把导出脚本补上", updatedAt: daysAgo(3) }),
      row({ content: "给他回那条消息", updatedAt: daysAgo(13) }),
    ]);
    expect(turn.openLoops).toEqual(["把导出脚本补上", "给他回那条消息"]);
    expect(turn.text).toContain("未完的事：把导出脚本补上；给他回那条消息");
  });

  it("超过 14 天且没人问起：不再出现", async () => {
    const { turn } = await turnOf([
      row({ content: "把导出脚本补上", updatedAt: daysAgo(40) }),
      row({ content: "给他回那条消息", updatedAt: daysAgo(2) }),
    ]);
    expect(turn.openLoops).toEqual(["给他回那条消息"]);
    expect(turn.text).not.toContain("把导出脚本补上");
  });

  it("超过 14 天但本轮原话撞上同话题：补且仅补 1 条", async () => {
    const stale = [
      row({ content: "把导出脚本补上", updatedAt: daysAgo(30) }),
      row({ content: "导出目录还没清", updatedAt: daysAgo(60) }),
      row({ content: "导出那份表格再核一遍", updatedAt: daysAgo(90) }),
    ];
    const { turn } = await turnOf(
      [
        row({ content: "先看这轮日志", updatedAt: daysAgo(1) }),
        row({ content: "把测试跑绿", updatedAt: daysAgo(2) }),
        ...stale,
      ],
      "导出脚本那边现在什么情况",
    );
    expect(turn.openLoops).toHaveLength(3);
    expect(turn.openLoops.slice(0, 2)).toEqual(["先看这轮日志", "把测试跑绿"]);
    const recalled = stale.filter((r) => turn.openLoops.includes(r.content));
    expect(recalled).toHaveLength(1);
    expect(turn.openLoops[2]).toBe(recalled[0]!.content);
    expect(turn.text).toContain(recalled[0]!.content);
  });

  it("活跃组已满三条时，被问起的旧事替掉末位而不是被切掉", async () => {
    // 稳态下活跃组几乎总满（三条都新鲜），若只追加，第 4 条会被 renderSoulTurnState 的
    // slice(0, OPEN_LOOPS_MAX) 静默切掉——那这个能力在生产上永远不触发，只剩用例里活。
    const { turn } = await turnOf(
      [
        row({ content: "先看这轮日志", updatedAt: daysAgo(1) }),
        row({ content: "把测试跑绿", updatedAt: daysAgo(2) }),
        row({ content: "补完那段注释", updatedAt: daysAgo(3) }),
        row({ content: "导出脚本还欠一次复核", updatedAt: daysAgo(50) }),
      ],
      "导出脚本那边现在什么情况",
    );
    expect(OPEN_LOOPS_MAX).toBe(3);
    expect(turn.openLoops).toEqual(["先看这轮日志", "把测试跑绿", "导出脚本还欠一次复核"]);
    expect(turn.text).toContain("导出脚本还欠一次复核");
  });

  it("超过 14 天但原话不共享中文二字词：不出现", async () => {
    const { turn } = await turnOf(
      [
        row({ content: "先看这轮日志", updatedAt: daysAgo(1) }),
        row({ content: "把导出脚本补上", updatedAt: daysAgo(40) }),
      ],
      "今天天气不错，出去走走",
    );
    expect(turn.openLoops).toEqual(["先看这轮日志"]);
    expect(turn.text).not.toContain("把导出脚本补上");
  });

  it("focusText 为空串时超期不出现", async () => {
    const { turn } = await turnOf(
      [
        row({ content: "先看这轮日志", updatedAt: daysAgo(1) }),
        row({ content: "把导出脚本补上", updatedAt: daysAgo(40) }),
      ],
      "",
    );
    expect(turn.openLoops).toEqual(["先看这轮日志"]);
  });

  it("updatedAt 缺失时回落 createdAt 判时效", async () => {
    const fresh = row({ content: "刚起头的那件事", createdAt: daysAgo(2) });
    const old = row({ content: "很久以前起头的那件事", createdAt: daysAgo(40) });
    expect(fresh).not.toHaveProperty("updatedAt");
    expect(old).not.toHaveProperty("updatedAt");
    const { turn } = await turnOf([old, fresh]);
    expect(turn.openLoops).toEqual(["刚起头的那件事"]);
  });

  it("active 组不超过 OPEN_LOOPS_MAX，且按原顺序取", async () => {
    const rows = [1, 2, 3, 4, 5].map((n) => row({ content: "第" + n + "件事", updatedAt: daysAgo(n) }));
    const { turn } = await turnOf(rows);
    expect(OPEN_LOOPS_MAX).toBe(3);
    expect(turn.openLoops).toEqual(["第1件事", "第2件事", "第3件事"]);
  });

  it("读库抛错时 fail-open：退回原顺序前 N 条，不做时效判断", async () => {
    const rows = [
      row({ content: "四十天前的旧事", updatedAt: daysAgo(40) }),
      row({ content: "昨天的事", updatedAt: daysAgo(1) }),
      row({ content: "前天的事", updatedAt: daysAgo(2) }),
      row({ content: "大前天的事", updatedAt: daysAgo(3) }),
    ];
    const { turn, seen } = await turnOf(rows, undefined, { failFirst: true });
    // 第一次按 ×4 宽读抛错，第二次按旧上限重读；两次都走 store，不向上抛。
    expect(seen).toEqual([OPEN_LOOPS_MAX * 4, OPEN_LOOPS_MAX]);
    expect(turn.openLoops).toEqual(["四十天前的旧事", "昨天的事", "前天的事"]);
    expect(turn.text).toContain("四十天前的旧事");
  });

  it("时刻不可解析的承诺当作活跃（宁多提，不误杀）", async () => {
    const broken = row({ content: "时间字段坏了的那件事", updatedAt: "not-a-date", createdAt: "also-bad" });
    const { turn } = await turnOf([broken, row({ content: "昨天的事", updatedAt: daysAgo(1) })]);
    expect(turn.openLoops).toEqual(["时间字段坏了的那件事", "昨天的事"]);
  });

  it("时效只改这一轮尾巴：库里的行与 status 原样，不写库", async () => {
    const rows = [
      row({ content: "四十天前的旧事", updatedAt: daysAgo(40) }),
      row({ content: "昨天的事", updatedAt: daysAgo(1) }),
    ];
    const { turn, writes } = await turnOf(rows, "四十天前那件旧事还记得吗");
    expect(turn.openLoops).toContain("昨天的事");
    expect(rows[0]!.status).toBe("open");
    expect(rows[0]!.updatedAt).toBe(daysAgo(40));
    expect(writes).toEqual([]);
  });

  it("活跃窗常量是 14 天", () => {
    expect(OPEN_LOOP_ACTIVE_DAYS).toBe(14);
  });
});
