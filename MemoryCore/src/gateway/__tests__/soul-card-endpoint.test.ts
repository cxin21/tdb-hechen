import { describe, expect, it, vi } from "vitest";
import type { ServerResponse } from "node:http";
import { handleSoulCardRoute, handleSoulTraitStateRoute } from "../soul-card-endpoint.js";
import { createHash } from "node:crypto";
import { SEED_LABELS, activationOf, normalizeDirection, seedStateFromSeeds } from "../../core/soul/traits.js";
import { seedLabelRows } from "../../core/soul/trait-drift.js";

const res = {} as ServerResponse;

function call(url: string, method = "GET", store: unknown = {}, deps: Record<string, unknown> = {}) {
  const sendJson = vi.fn();
  return handleSoulCardRoute(new URL(url, "http://localhost"), method, sendJson, res, {
    getStore: () => store as never,
    ...deps,
  }).then((handled) => ({ handled, sendJson }));
}

describe("GET /v3/soul/card/meta（A4r3：只取版本，不渲染整卡）", () => {
  // 行形状取 SoulSnapshotRow（MemoryCore/src/core/store/types.ts:950）：snake_case，
  // parsePreviousCard 只认 row.payload_json，写成 camelCase 会被解析成 null。
  const snapshotRow = (version: number) => ({
    ts: "2026-11-22T00:00:00.000Z",
    content_hash: "h".repeat(64),
    version,
    trigger: "manual",
    payload_json: JSON.stringify({ kind: "persona-card", version, hash: "h".repeat(64), text: "卡正文", chars: 3 }),
  });

  it("只回 version/hash/chars，不渲染、不写、字段里没有正文", async () => {
    const writeSoulSnapshot = vi.fn();
    const store = {
      readLastSoulSnapshot: async () => snapshotRow(7),
      listSoulPersona: async () => [],
      readSoulTraitState: async () => null,
      listSoulTraitLabels: async () => [],
      writeSoulSnapshot,
    };
    const { handled, sendJson } = await call("/v3/soul/card/meta?team=t&user=u&agent=a", "GET", store);
    expect(handled).toBe(true);
    const [, status, payload] = sendJson.mock.calls[0]!;
    expect(status).toBe(200);
    const data = (payload as { data: Record<string, unknown> }).data;
    // A4r4：source=snapshot 是必须自陈的——这组数字来自已落库那一版（tick 时刻正文），
    // 不是 /v3/soul/card 当下渲染的正文（生产同一时刻 chars 1571 vs 1572）。
    expect(data).toEqual({ version: 7, hash: "h".repeat(64), chars: 3, source: "snapshot" });
    expect("text" in data).toBe(false);
    expect(writeSoulSnapshot).not.toHaveBeenCalled();
  });

  it("还没落过快照 → data: null（这不是失败，插件据此不换卡）", async () => {
    const store = {
      readLastSoulSnapshot: async () => null,
      listSoulPersona: async () => [],
      readSoulTraitState: async () => null,
      listSoulTraitLabels: async () => [],
    };
    const { sendJson } = await call("/v3/soul/card/meta?team=t&user=u&agent=a", "GET", store);
    const [, status, payload] = sendJson.mock.calls[0]!;
    expect(status).toBe(200);
    expect((payload as { data: unknown }).data).toBeNull();
  });

  it("store 未就绪 → 503（与整卡同口径，插件侧 fail-open 保留旧卡）", async () => {
    const sendJson = vi.fn();
    const handled = await handleSoulCardRoute(new URL("http://localhost/v3/soul/card/meta"), "GET", sendJson, res, {
      getStore: () => null,
    });
    expect(handled).toBe(true);
    expect(sendJson.mock.calls[0]?.[1]).toBe(503);
  });

  it("非 GET 交回 dispatch；/v3/soul/card/meta 之外的路径仍返回 false", async () => {
    expect((await call("/v3/soul/card/meta", "POST")).handled).toBe(false);
    expect((await call("/v3/soul/card/metadata")).handled).toBe(false);
  });
});

describe("GET /v3/soul/card/meta · personaValidFrom（A3r4 第②条：证据时刻自证）", () => {
  const snapshotRow = (version: number) => ({
    ts: "2026-11-22T00:00:00.000Z",
    content_hash: "h".repeat(64),
    version,
    trigger: "manual",
    payload_json: JSON.stringify({ kind: "persona-card", version, hash: "h".repeat(64), text: "卡正文", chars: 3 }),
  });

  it("读出「valid_from == created_at」的分层比例，episode-history 单列一档", async () => {
    const seen: { sql: string; params: unknown[] }[] = [];
    const fakeDb = {
      prepare: (sql: string) => ({
        all: (...params: unknown[]) => {
          seen.push({ sql, params });
          return [
            { layer: "identity", n: 10, eq: 9, eh: 0, ehEq: 0 },
            { layer: "relationship", n: 4, eq: 4, eh: 4, ehEq: 4 },
          ];
        },
      }),
    };
    const store = { readLastSoulSnapshot: async () => snapshotRow(7), getRawDb: () => fakeDb };
    const { sendJson } = await call("/v3/soul/card/meta?team=t&user=u&agent=a", "GET", store);
    // A3r5：聚合必须按租户收窄。旧实现没有 WHERE，把全库 434 行报给每个租户
    // （同刻该 agent 实际 57/57）。这里同时锁 SQL 里有没有 WHERE 和三个绑定值。
    expect(seen).toHaveLength(1);
    expect(seen[0]!.sql).toContain("WHERE team_id = ? AND user_id = ? AND agent_id = ?");
    expect(seen[0]!.params).toEqual(["t", "u", "a"]);
    const payload = sendJson.mock.calls[0]?.[2] as {
      personaValidFrom: { layers: unknown[]; total: { rows: number; eq: number } };
    };
    expect(payload.personaValidFrom.layers).toEqual([
      { layer: "identity", rows: 10, eq: 9, episodeHistoryRows: 0, episodeHistoryEq: 0 },
      { layer: "relationship", rows: 4, eq: 4, episodeHistoryRows: 4, episodeHistoryEq: 4 },
    ]);
    expect(payload.personaValidFrom.total).toEqual({ rows: 14, eq: 13 });
  });

  it("读不到 raw db（无 getRawDb）→ 整个字段省略，不冒充 0", async () => {
    const store = { readLastSoulSnapshot: async () => snapshotRow(7) };
    const { sendJson } = await call("/v3/soul/card/meta?team=t&user=u&agent=a", "GET", store);
    const payload = sendJson.mock.calls[0]?.[2] as Record<string, unknown>;
    expect("personaValidFrom" in payload).toBe(false);
  });

  it("raw db 抛错 → 字段省略，端点本身仍 200", async () => {
    const store = {
      readLastSoulSnapshot: async () => snapshotRow(7),
      getRawDb: () => {
        throw new Error("db down");
      },
    };
    const sendJson = vi.fn();
    const handled = await handleSoulCardRoute(
      new URL("http://localhost/v3/soul/card/meta?team=t&user=u&agent=a"),
      "GET",
      sendJson,
      res,
      { getStore: () => store as never },
    );
    expect(handled).toBe(true);
    expect(sendJson.mock.calls[0]?.[1]).toBe(200);
    expect("personaValidFrom" in (sendJson.mock.calls[0]?.[2] as Record<string, unknown>)).toBe(false);
  });

  it("SQL 抛错（表不存在等）→ 字段省略，不 500", async () => {
    const fakeDb = {
      prepare: () => ({
        all: () => {
          throw new Error("no such table: soul_persona");
        },
      }),
    };
    const store = { readLastSoulSnapshot: async () => snapshotRow(7), getRawDb: () => fakeDb };
    const { sendJson } = await call("/v3/soul/card/meta?team=t&user=u&agent=a", "GET", store);
    expect(sendJson.mock.calls[0]?.[1]).toBe(200);
    expect("personaValidFrom" in (sendJson.mock.calls[0]?.[2] as Record<string, unknown>)).toBe(false);
  });
});

describe("GET /v3/soul/card · /v3/soul/turn（S2 注入数据源）", () => {
  it("只认 GET 与两条路径，其余交回 dispatch", async () => {
    expect((await call("/v3/soul/card", "POST")).handled).toBe(false);
    expect((await call("/v3/other")).handled).toBe(false);
  });

  it("store 未就绪 → 503，插件侧据此 fail-open", async () => {
    const sendJson = vi.fn();
    const handled = await handleSoulCardRoute(new URL("http://localhost/v3/soul/card"), "GET", sendJson, res, {
      getStore: () => null,
    });
    expect(handled).toBe(true);
    expect(sendJson.mock.calls[0]?.[1]).toBe(503);
    expect(sendJson.mock.calls[0]?.[2]).toMatchObject({ message: "soul_card_unavailable" });
  });

  it("GET card 纯读：返回版本/文本/来源，且绝不落快照", async () => {
    const writeSoulSnapshot = vi.fn();
    const store = {
      readLastSoulSnapshot: async () => null,
      listSoulPersona: async () => [],
      readSoulTraitState: async () => null,
      listSoulTraitLabels: async () => [],
      writeSoulSnapshot,
    };
    const { handled, sendJson } = await call("/v3/soul/card?team=t&user=u&agent=a", "GET", store);
    expect(handled).toBe(true);
    const [, status, payload] = sendJson.mock.calls[0]!;
    expect(status).toBe(200);
    const data = (payload as { data: Record<string, unknown> }).data;
    expect(typeof data.version).toBe("number");
    expect(typeof data.hash).toBe("string");
    // P5 第二轮：读法已移出卡面（也不再进注入面），卡面只剩她是谁 / 关系两段。
    expect(String(data.text)).not.toContain("读法");
    // v13：来源是九块的键。这个 fixture 没有观察层行、也没给 name，
    // 而 A1r7 之后 name 为空不再渲染「（未命名）」占位 ⇒ 第一眼整块 absent，九块全如实记 absent。
    expect(data.schema).toBe("13");
    expect(data.sources).toMatchObject({ firstLook: "absent", character: "absent", us: "absent" });
    const blocks = data.blocks as Array<{ id: string; chars: number }>;
    expect(blocks.map((b) => b.id)).toEqual([
      "firstLook",
      "life",
      "character",
      "voice",
      "us",
      "now",
      "memory",
      "boundaries",
      "recent",
    ]);
    expect(writeSoulSnapshot).not.toHaveBeenCalled();
  });

  it("?audit=1：显式审计才把本次真正返回的正文落一行快照（正文/hash 与响应逐字一致）", async () => {
    const writeSoulSnapshot = vi.fn(async () => {});
    const store = {
      readLastSoulSnapshot: async () => null,
      listSoulPersona: async () => [],
      readSoulTraitState: async () => null,
      listSoulTraitLabels: async () => [],
      writeSoulSnapshot,
    };
    const { sendJson } = await call("/v3/soul/card?team=t&user=u&agent=a&audit=1", "GET", store);
    const [, status, payload] = sendJson.mock.calls[0]!;
    expect(status).toBe(200);
    const data = (payload as { data: Record<string, unknown> }).data;
    expect(writeSoulSnapshot).toHaveBeenCalledTimes(1);
    const [, snap] = writeSoulSnapshot.mock.calls[0]! as unknown as [unknown, { contentHash: string; payloadJson: string }];
    // 快照必须记这一次渲染的结果，否则事后无法按 hash 复算（P1-7）。
    expect(snap.contentHash).toBe(data.hash);
    expect(JSON.parse(snap.payloadJson).text).toBe(data.text);
  });

  it("textHash：卡正文的 SHA-256（64 hex），两次调用稳定，旧 hash 口径不变", async () => {
    const store = {
      readLastSoulSnapshot: async () => null,
      listSoulPersona: async () => [],
      readSoulTraitState: async () => null,
      listSoulTraitLabels: async () => [],
    };
    const first = await call("/v3/soul/card?team=t&user=u&agent=a", "GET", store);
    const data = (first.sendJson.mock.calls[0]![2] as { data: { hash: string; text: string; textHash: string } }).data;
    expect(typeof data.hash).toBe("string");
    expect(data.textHash).toMatch(/^[0-9a-f]{64}$/);
    expect(data.textHash).toBe(createHash("sha256").update(data.text, "utf8").digest("hex"));
    const second = await call("/v3/soul/card?team=t&user=u&agent=a", "GET", store);
    expect((second.sendJson.mock.calls[0]![2] as { data: { textHash: string } }).data.textHash).toBe(data.textHash);
  });

  it("渲染异常 → 503 soul_card_failed（不抛给会话）", async () => {
    const store = {
      readLastSoulSnapshot: async () => {
        throw new Error("db locked");
      },
    };
    const { sendJson } = await call("/v3/soul/card", "GET", store);
    expect(sendJson.mock.calls[0]?.[1]).toBe(503);
    expect(sendJson.mock.calls[0]?.[2]).toMatchObject({ message: "soul_card_failed" });
  });

  it("GET turn 返回心境 + 未完的事，字符数上报", async () => {
    const store = {
      readSoulState: async () => ({
        valence: 0,
        arousal: 0.3,
        baselineValence: 0,
        baselineArousal: 0.3,
        sampleCount: 3,
        updatedAt: "2026-11-07T12:00:00.000Z",
      }),
      listSoulPromises: async () => [
        { promiseId: "p1", content: "把这步收口", status: "open", source: "episode", refKey: "", createdAt: "", updatedAt: "" },
      ],
    };
    const { sendJson } = await call("/v3/soul/turn", "GET", store);
    const data = (sendJson.mock.calls[0]![2] as { data: { text: string; openLoops: string[]; chars: number } }).data;
    expect(data.text).toContain("近期心境");
    expect(data.openLoops).toEqual(["把这步收口"]);
    expect(data.chars).toBe(data.text.length);
    expect(data.chars).toBeLessThanOrEqual(400);
  });
  it("§6：GET turn 默认带上运行时状态 state，旧 text 逐字不变", async () => {
    const store = {
      readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, sampleCount: 3, updatedAt: "2026-11-11T00:00:00.000Z" }),
      readSoulMoodState: async () => ({ label: "平稳", valence: 0.5, arousal: 0.3, half_life_hours: 36, updated_at: "2026-11-11T12:00:00.000Z", cause_event_ids_json: "[]" }),
      listSoulPromises: async () => [],
      listSoulCalibration: async () => [],
      listSoulGoals: async () => [],
      listSoulPersons: async () => [],
      listSoulPersonRelations: async () => [],
      getSoulWorkingState: async () => null,
    };
    const on = await call("/v3/soul/turn?team=t&user=u&agent=a", "GET", store);
    const onData = (on.sendJson.mock.calls[0]![2] as { data: Record<string, unknown> }).data;
    expect(onData.state).toBeDefined();
    const st = onData.state as Record<string, unknown>;
    for (const k of ["mood", "relation", "goals", "working", "warnings", "asOf", "evidenceIds", "stateHash", "dynamicText"]) {
      expect(st).toHaveProperty(k);
    }
    expect((st.dynamicText as string).length).toBeLessThanOrEqual(400);
    // flag off 走旧路径：text 逐字一致，且响应不带 state 字段。
    const off = await call("/v3/soul/turn?team=t&user=u&agent=a", "GET", store, { runtimeStateEnabled: false });
    const offData = (off.sendJson.mock.calls[0]![2] as { data: Record<string, unknown> }).data;
    expect(offData.state).toBeUndefined();
    expect(offData.text).toBe(onData.text);
    // 2026-11-27（用户 m01230）：sections 是「每轮现渲染的第四、五段」，与运行时状态
    // 无关——runtimeStateEnabled 关掉时它照给（关掉的只是 state），text 仍逐字一致。
    //
    // 2026-12-07（ADR-0033 通道 B）：sections 不再恒在。这一版把性格节改成「带时刻的行为
    // 事实」，素材是 episode 池；本用例的 store 没有 listSoulEpisodes、也没有情绪事件，
    // 因此 character/emotion 都是空串 → 响应里没有 sections。旧实现恒印六轴数值，所以恒非空；
    // 那个「恒在」是被删掉的结论面，不是契约。有证据时的形态由下一个用例守。
    expect(Object.keys(offData).sort()).toEqual(["chars", "openLoops", "text"]);
  });


  it("§6：有行为证据时 sections.character 才出现（无证据不给结论，ADR-0033）", async () => {
    // 行为节只认 14 天窗口内的事件；端点路没有注入 now，所以夹具必须相对真实时钟取，
    // 写死日期会在跑测试的那天变成「窗口外」而静默空节（这正是本节要防的假绿）。
    const recentAt = new Date(Date.now() - 3_600_000).toISOString();
    const store = {
      readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, sampleCount: 3, updatedAt: "2026-11-11T00:00:00.000Z" }),
      readSoulMoodState: async () => null,
      listSoulPromises: async () => [],
      listSoulCalibration: async () => [],
      listSoulGoals: async () => [],
      getSoulWorkingState: async () => null,
      listSoulEpisodes: async () => [
        {
          episodeId: "ep-1",
          at: recentAt,
          day: recentAt.slice(0, 10),
          kind: "correction",
          title: "他把一条没跑过的结论按回去",
          object: "复现",
          participants: ["他", "我"],
          userStance: "他说：先跑一遍真的，别猜",
          agentStance: "我说：好，我先把复现跑出来",
          agentStanceFull: "我先跑了一遍复现，把日志抓全再改。",
          cost: "",
          outcome: "他点头了",
          valence: 0.1,
          arousal: 0.2,
          intensity: 0.2,
          evidenceIds: ["r1"],
          sessionId: "s1",
          quote: "",
          affectSource: "rule",
        },
      ],
    };
    const { sendJson } = await call("/v3/soul/turn?team=t&user=u&agent=a", "GET", store);
    const data = (sendJson.mock.calls[0]![2] as { data: Record<string, unknown> }).data;
    const sections = data.sections as { character?: string } | undefined;
    expect(sections?.character ?? "").toContain("## 【你最近是怎么做的】");
    expect(sections?.character ?? "").toContain("你：我先跑了一遍复现");
  });

  // ADR-0030 D3 + ADR-0032：尾巴只交代处境，红线不拼成「红线：…」进文本；
  // flags 八字段（tone/initiative/…）已随规则链退场——它们算完即弃，没有消费方。
  it("§6：红线不进动态段，也不再有 flags 中间量（ADR-0030 D3 / ADR-0032）", async () => {
    const store = {
      readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, sampleCount: 3, updatedAt: "2026-11-11T00:00:00.000Z" }),
      readSoulMoodState: async () => null,
      listSoulPromises: async () => [],
      listSoulCalibration: async () => [],
      listSoulGoals: async () => [],
      getSoulWorkingState: async () => null,
    };
    const getReadAgentProfile = () => async () => ({
      redlines: [
        { text: "不虚报进度", active: true },
        { text: "旧红线已撤销", active: false },
      ],
    });
    const { sendJson } = await call("/v3/soul/turn?team=t&user=u&agent=a", "GET", store, { getReadAgentProfile });
    const st = (sendJson.mock.calls[0]![2] as { data: { state: { dynamicText: string; flags?: unknown } } }).data.state;
    expect(st).not.toHaveProperty("flags");
    expect(st.dynamicText).not.toContain("红线：");
    expect(st.dynamicText).not.toContain("不虚报进度");
    expect(st.dynamicText).not.toContain("旧红线已撤销");
    expect(st.dynamicText).toContain("现在：");
  });
  // ADR-0030 D3：处境行的内容来自 State（这里用 working_state），预算收窄时整段让位，
  // 不交半句；也让「stateBudget 真的被装配器消费」这条回归继续有效。
  it("§6/§8：stateBudget 参数被采纳，装不下就整段让位", async () => {
    const store = () => ({
      readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, sampleCount: 3, updatedAt: "2026-11-11T00:00:00.000Z" }),
      readSoulMoodState: async () => null,
      listSoulPromises: async () => [],
      listSoulCalibration: async () => [],
      listSoulGoals: async () => [],
      getSoulWorkingState: async () => ({ current_focus: "把锚卡的三段渲染改完，再跑一遍门禁" }),
    });
    const wide = await call("/v3/soul/turn?team=t&user=u&agent=a", "GET", store());
    const wideText = ((wide.sendJson.mock.calls[0]![2] as { data: { state: { dynamicText: string } } }).data.state.dynamicText) ?? "";
    expect(wideText).toContain("把锚卡的三段渲染改完");
    const narrow = await call("/v3/soul/turn?team=t&user=u&agent=a&stateBudget=12", "GET", store());
    const narrowState = (narrow.sendJson.mock.calls[0]![2] as { data: { state: { dynamicText: string; warnings: string[] } } }).data.state;
    expect(narrowState.dynamicText.length).toBeLessThanOrEqual(12);
    expect(narrowState.dynamicText).not.toContain("把锚卡");
    expect(narrowState.warnings.some((w) => w.startsWith("budget_dropped:"))).toBe(true);
  });

  // ADR-0030 D3：尾巴只交代处境。六轴不再从这里出去——它的唯一出口是卡面「她是谁」段
  // （soul-temperament.test.ts 锁了「换轴 → 卡正文与 hash 都变」）。这两条测的是
  // 「人格表单怎么变，处境行都不跟着变」，防止有人把第二出口悄悄接回来。
  const personaStore = () => ({
    readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, sampleCount: 3, updatedAt: "2026-11-11T00:00:00.000Z" }),
    readSoulMoodState: async () => null,
    readSoulTraitState: async () => null,
    listSoulPromises: async () => [],
    listSoulCalibration: async () => [],
    listSoulGoals: async () => [],
    getSoulWorkingState: async () => ({ current_focus: "把锚卡的三段渲染改完" }),
  });
  it("§6/D3：六轴不进动态段——两个人格的处境行逐字相同，都不带「做事：」", async () => {
    const coldProfile = () => async () => ({
      traits: [
        { label: "冷淡", weight: 0.35 },
        { label: "直接", weight: 0.3 },
        { label: "守界", weight: 0.2 },
        { label: "果断", weight: 0.15 },
      ],
      redlines: [],
    });
    const sweetProfile = () => async () => ({
      traits: [
        { label: "温和", weight: 0.3 },
        { label: "体贴", weight: 0.3 },
        { label: "幽默", weight: 0.2 },
        { label: "好奇", weight: 0.2 },
      ],
      redlines: [],
    });
    const cold = await call("/v3/soul/turn?team=t&user=u&agent=a-cold", "GET", personaStore(), { getReadAgentProfile: coldProfile });
    const sweet = await call("/v3/soul/turn?team=t&user=u&agent=a-sweet", "GET", personaStore(), { getReadAgentProfile: sweetProfile });
    const coldText = (cold.sendJson.mock.calls[0]![2] as { data: { state: { dynamicText: string } } }).data.state.dynamicText;
    const sweetText = (sweet.sendJson.mock.calls[0]![2] as { data: { state: { dynamicText: string } } }).data.state.dynamicText;
    expect(coldText).toBe(sweetText);
    expect(coldText).toContain("现在：");
    expect(coldText).not.toContain("做事：");
    expect(coldText).not.toContain("我说话是这样");
  });
  it("§6/D3：没声明人格（traits 为空）时处境行一样，不会凭空多出一句倾向", async () => {
    const getReadAgentProfile = () => async () => ({ traits: [], redlines: [] });
    const { sendJson } = await call("/v3/soul/turn?team=t&user=u&agent=a", "GET", personaStore(), { getReadAgentProfile });
    const st = (sendJson.mock.calls[0]![2] as { data: { state: { dynamicText: string } } }).data.state;
    expect(st.dynamicText).toContain("现在：");
    expect(st.dynamicText).not.toContain("做事：");
  });

  it("§6：状态读失败不拖垮 turn（fail-open），warnings 标 absent", async () => {
    const store = {
      readSoulState: async () => ({ valence: 0, arousal: 0.3, baselineValence: 0, baselineArousal: 0.3, sampleCount: 3, updatedAt: "2026-11-11T00:00:00.000Z" }),
      readSoulMoodState: async () => { throw new Error("db locked"); },
      listSoulPromises: async () => [],
      listSoulCalibration: async () => [],
    };
    const { sendJson } = await call("/v3/soul/turn?team=t&user=u&agent=a", "GET", store);
    expect(sendJson.mock.calls[0]?.[1]).toBe(200);
    const st = (sendJson.mock.calls[0]![2] as { data: { state: { warnings: string[] } } }).data.state;
    expect(st.warnings).toContain("absent");
  });
});

describe("GET /v3/soul/trait-state（表单两栏数据源）", () => {
  const route = (url: string, store: unknown, profile?: unknown) =>
    handleSoulTraitStateRoute(
      new URL(url, "http://localhost"),
      "GET",
      sendJson,
      res,
      {
        getStore: () => store as never,
        getReadAgentProfile: () => (profile === undefined ? null : async () => profile as never),
      },
    );
  // vi.fn 的 Mock<Procedure> 与 sendJson 的窄签名不兼容，测试里只要能读 mock.calls。
  let sendJson: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  it("只认 GET /v3/soul/trait-state，其余交回 dispatch", async () => {
    sendJson = vi.fn();
    expect(await route("/v3/soul/card", {})).toBe(false);
  });

  const traitsOf = (payload: unknown) =>
    (payload as { data: { traits: Array<Record<string, unknown>> } }).data.traits;

  it("无状态行：与卡同源——nowWeight 由种子现算、drifted 全 false、seedSource=seed", async () => {
    sendJson = vi.fn();
    const handled = await route(
      "/v3/soul/trait-state?team=t&user=u&agent=a",
      { readSoulTraitState: () => null, listSoulTraitLabels: () => [] },
      { traits: [{ label: "严谨", weight: 0.4 }, { label: "好奇", weight: 0.2 }] },
    );
    expect(handled).toBe(true);
    const [res0, status, payload] = sendJson.mock.calls[0]!;
    expect(status).toBe(200);
    expect(res0).toBe(res);
    // 信封：与 /card、/turn 同形；不再是裸 JSON。
    expect((payload as { code: number }).code).toBe(0);
    const envelope = payload as { data: { seedSource: string } };
    expect(envelope.data.seedSource).toBe("seed");
    const traits = traitsOf(payload);
    expect(traits.map((t) => t.label)).toEqual(["严谨", "好奇"]);
    // 审墨 A2：卡按 seedState 显示 0.8/0.7…，这一屏必须同源，不许给 0.5 / 0。
    const seedState = seedStateFromSeeds([{ label: "严谨", weight: 0.4 }, { label: "好奇", weight: 0.2 }]);
    const strictDirection = normalizeDirection(SEED_LABELS.find((seed) => seed.label === "严谨")!.direction);
    expect(traits[0]!.nowWeight).toBe(Number(activationOf(seedState, strictDirection).toFixed(2)));
    expect(traits.every((t) => Number(t.nowWeight) > 0)).toBe(true);
    expect(traits.every((t) => t.drifted === false)).toBe(true);
    const text = JSON.stringify(payload);
    for (const axis of ["warmth", "agency", "rigor", "openness", "stability", "boundary", "tanh", "α"]) {
      expect(text).not.toContain(axis);
    }
  });

  it("零漂移：declared 2 条、drifted 全 false（不许拿 act 去比声明权重）", async () => {
    sendJson = vi.fn();
    const seedState = seedStateFromSeeds([{ label: "严谨", weight: 0.5 }, { label: "好奇", weight: 0.3 }]);
    await route(
      "/v3/soul/trait-state?team=t&user=u&agent=a",
      { readSoulTraitState: () => ({ state: { ...seedState }, seedState: { ...seedState }, updatedAt: "2026-11-07T00:00:00.000Z" }), listSoulTraitLabels: () => [] },
      { traits: [{ label: "严谨", weight: 0.5 }, { label: "好奇", weight: 0.3 }] },
    );
    const payload = sendJson.mock.calls[0]![2] as { updatedAt: string; data: { traits: Array<{ label: string; seedWeight: number; nowWeight: number; drifted: boolean }> } };
    expect(payload.data.traits.map((t) => t.label)).toEqual(["严谨", "好奇"]);
    expect(payload.data.traits.every((t) => t.drifted === false)).toBe(true);
    expect((payload as { data: { seedSource?: string } }).data.seedSource).toBe("state");
    // nowWeight 仍是 act（展示口径），声明权重只进 seedWeight。
    expect(payload.data.traits[0]!.seedWeight).toBe(0.5);
    expect(payload.data.traits[0]!.nowWeight).toBeGreaterThanOrEqual(0);
  });

  it("同量纲漂移：某轴推 0.006 → drifted=true；推 0.004 → false（epsilon=0.005）", async () => {
    sendJson = vi.fn();
    const seedState = seedStateFromSeeds([{ label: "严谨", weight: 0.5 }]);
    const pushed = { ...seedState, rigor: seedState.rigor + 0.006 };
    await route(
      "/v3/soul/trait-state?team=t&user=u&agent=a",
      { readSoulTraitState: () => ({ state: pushed, seedState, updatedAt: "2026-11-07T00:00:00.000Z" }), listSoulTraitLabels: () => [] },
      { traits: [{ label: "严谨", weight: 0.5 }] },
    );
    const t1 = traitsOf(sendJson.mock.calls[0]![2]);
    expect(t1.length).toBe(1);
    expect(t1[0]!.drifted).toBe(true);

    sendJson = vi.fn();
    const small = { ...seedState, rigor: seedState.rigor + 0.004 };
    await route(
      "/v3/soul/trait-state?team=t&user=u&agent=a",
      { readSoulTraitState: () => ({ state: small, seedState, updatedAt: "2026-11-07T00:00:00.000Z" }), listSoulTraitLabels: () => [] },
      { traits: [{ label: "严谨", weight: 0.5 }] },
    );
    expect(traitsOf(sendJson.mock.calls[0]![2])[0]!.drifted).toBe(false);
  });

  it("自生长标签：evidence>0 且未 dormant 才出；evidence=0 的种子不出现", async () => {
    sendJson = vi.fn();
    // 模拟生产：18 条种子行 evidence=0，只有「通透」攒到 5 条证据。
    const rows = seedLabelRows(SEED_LABELS, "2026-11-07T00:00:00.000Z").map((r) => ({
      ...r,
      evidence: r.label === "通透" ? 5 : 0,
    }));
    await route(
      "/v3/soul/trait-state?team=t&user=u&agent=a",
      { readSoulTraitState: () => null, listSoulTraitLabels: () => rows },
      { traits: [] },
    );
    const labels = traitsOf(sendJson.mock.calls[0]![2]).map((t) => t.label);
    expect(labels).toContain("通透");
    expect(labels).not.toContain("冷淡");
    expect(labels.length).toBe(1);
  });

  it("读状态抛错 → 503 soul_trait_state_failed（信封同形）", async () => {
    sendJson = vi.fn();
    await route("/v3/soul/trait-state?team=t&user=u&agent=a", {
      readSoulTraitState: () => {
        throw new Error("db locked");
      },
    });
    expect(sendJson.mock.calls[0]?.[1]).toBe(503);
    expect(sendJson.mock.calls[0]?.[2]).toMatchObject({ code: 503, message: "soul_trait_state_failed" });
  });
});
