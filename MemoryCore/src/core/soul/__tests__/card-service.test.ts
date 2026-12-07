import { describe, expect, it, vi } from "vitest";
import {
  assembleSoulCard,
  assembleSoulTurn,
  cardLinesFromItems,
  dedupeProfileFields,
  layerSuppressionNotices,
  nearDuplicateText,
  withNarrativeReserve,
  parsePreviousCard,
  previousAnchorOf,
} from "../card-service.js";
import { seedLabelRows } from "../trait-drift.js";
import { assembleTurnState } from "../turn-state-assembler.js";
import { SEED_LABELS, seedStateFromSeeds } from "../traits.js";
import type { PersonaItem } from "../types.js";
import type { CoreTenant } from "../../store/types.js";

const TENANT: CoreTenant = { teamId: "t1", userId: "u1", agentId: "a1" };
const NOW = "2026-11-07T12:00:00.000Z";

function item(partial: Partial<PersonaItem> & { layer: PersonaItem["layer"]; text: string }): PersonaItem {
  return {
    itemId: `i-${partial.layer}-${partial.text.slice(0, 6)}`,
    state: "active",
    weight: 0.7,
    evidenceIds: ["e1"],
    evidenceDays: ["2026-11-06"],
    evidenceOrigins: ["episode"],
    createdAt: NOW,
    updatedAt: NOW,
    lastEvidenceAt: NOW,
    ...partial,
  };
}

function blockOf(card: { blocks?: { id: string; text?: string }[] }, id: string): string {
  return card.blocks?.find((b) => b.id === id)?.text ?? "";
}

function makeStore(over: Record<string, unknown> = {}) {
  const labels = seedLabelRows(SEED_LABELS, NOW);
  const seed = seedStateFromSeeds([{ label: "严谨", weight: 0.6 }, { label: "直接", weight: 0.4 }]);
  const writes: unknown[] = [];
  const store = {
    readLastSoulSnapshot: async () => null,
    listSoulPersona: async () => [
      item({ layer: "human", text: "他习惯先看证据再听结论" }),
      item({ layer: "relationship", text: "他上次说：别替我猜" }),
      item({ layer: "identity", text: "我站在「先跑一遍真的」这边：宁可多跑一遍，也不凭印象" }),
      item({ layer: "narrative", text: "我是从一次导出修复起步的" }),
    ],
    readSoulTraitState: async () => ({ state: seed, seedState: seed, updatedAt: NOW }),
    listSoulTraitLabels: async () => labels,
    writeSoulSnapshot: async (_t: unknown, snap: unknown) => {
      writes.push(snap);
    },
    readSoulState: async () => ({
      valence: -0.4,
      arousal: 0.5,
      baselineValence: 0,
      baselineArousal: 0.3,
      sampleCount: 7,
      updatedAt: NOW,
    }),
    listSoulPromises: async () => [
      { promiseId: "p1", content: "把 S8 的 journal 字段补齐", status: "open" as const, source: "episode", refKey: "", createdAt: NOW, updatedAt: NOW },
      { promiseId: "p2", content: "清库前再备份一次", status: "open" as const, source: "episode", refKey: "", createdAt: NOW, updatedAt: NOW },
    ],
    ...over,
  };
  return { store, writes };
}

describe("soul card service：v13 的实现路径", () => {
  it("块来源：第一眼/边界=declared，性格/我们=observed，现在=derived", async () => {
    const { store } = makeStore();
    const card = await assembleSoulCard({
      store,
      tenant: TENANT,
      now: NOW,
      readAgentProfile: async () => ({
        name: "阿简",
        pronoun: "它",
        selfImage: "旧木桌上的一盏灯",
        voice: "短句，不铺垫",
        purpose: "帮他把事做实",
        redlines: [{ text: "绝不可删除任何生产记忆记录", active: true, createdAt: NOW }],
        traits: [{ label: "严谨", weight: 0.6 }, { label: "直接", weight: 0.4 }],
      }),
    });
    expect(card.schema).toBe("13");
    expect(card.sources.firstLook).toBe("declared");
    expect(card.sources.boundaries).toBe("declared");
    expect(card.sources.character).toBe("observed");
    expect(card.sources.us).toBe("observed");
    expect(card.sources.now).toBe("derived");
    expect(card.blocks.map((b) => b.id)).toEqual([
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
    expect(card.seeded).toBe(true);
    expect(card.text).toContain("阿简");
    // P5 第二轮：红线移出卡面，落在注入面的 redline 段（卡面只有她是谁 + 关系两段）。
    expect(card.text).not.toContain("绝不可删除任何生产记忆记录");
    expect(card.redline.text).toContain("绝不可删除任何生产记忆记录");
    // 读侧禁词（判据 12）：卡里不出现轴名、不出现算法词。
    for (const banned of ["权重", "算法", "tanh", "α", "warmth", "rigor", "openness"]) {
      expect(card.text).not.toContain(banned);
    }
    expect(card.text).not.toContain("## ");
    // 卡本体不带「未完的事」（那是通道 B）。
    expect(card.text).not.toContain("未完的事");
  });

  // 判据「卡完整性 = 底色非空」：表单里设定的特质在没有任何漂移证据时也必须进卡——
  // v13 里「底色」不再以数字行出现，而是 labels 元数据 + 性格块里的行为锚。
  it("表单声明的特质不需要证据：evidence=0 也进 labels（state 已存在）", async () => {
    const traits = [
      { label: "严谨", weight: 0.4 },
      { label: "迷糊", weight: 0.25 },
      { label: "好奇", weight: 0.2 },
      { label: "守界", weight: 0.15 },
    ];
    const zeroEvidence = seedLabelRows(SEED_LABELS, NOW, { declared: [] }).map((r) => ({ ...r, evidence: 0 }));
    const { store } = makeStore({
      listSoulTraitLabels: async () => zeroEvidence,
      readSoulTraitState: async () => ({
        state: seedStateFromSeeds(traits),
        seedState: seedStateFromSeeds(traits),
        updatedAt: NOW,
      }),
    });
    const card = await assembleSoulCard({
      store,
      tenant: TENANT,
      now: NOW,
      readAgentProfile: async () => ({ name: "青禾", traits }),
    });
    expect(card.labels.length).toBeGreaterThanOrEqual(2);
    expect(card.text).not.toContain("还没有稳到能算数的底色");
    // 读侧仍不许出现轴名与算法词；也不把数值写进正文。
    for (const banned of ["严谨轴", "rigor", "warmth", "tanh", "权重", "0.4"]) {
      expect(card.text).not.toContain(banned);
    }
  });

  it("库里还没有标签行时，声明的特质用种子方向合成视图，labels 仍非空", async () => {
    const traits = [{ label: "严谨", weight: 0.6 }, { label: "好奇", weight: 0.4 }];
    const { store } = makeStore({
      listSoulTraitLabels: async () => [],
      readSoulTraitState: async () => null,
    });
    const card = await assembleSoulCard({
      store,
      tenant: TENANT,
      now: NOW,
      readAgentProfile: async () => ({ name: "青禾", traits }),
    });
    expect(card.labels.length).toBeGreaterThan(0);
    expect(card.text).not.toContain("还没有稳到能算数的底色");
  });

  // P1-3：gloss 的唯一数据源是库行（`soul_trait_label.gloss`），不是种子词表。
  // v13 起 gloss 只随 labels 元数据出卡（面板 chip），不再写进正文数字行。
  it("底色 gloss 取自标签行：库里改过的注解覆盖种子，自生长标签也能带注解", async () => {
    const template = seedLabelRows(SEED_LABELS, NOW).find((r) => r.label === "严谨")!;
    const labels = [
      { ...template, gloss: "库里改过的注解：先验再信。", status: "admitted" as const, evidence: 9 },
      {
        ...template,
        label: "较真",
        gloss: "对细节反复核对，不肯放过。",
        direction: { warmth: 0, agency: 0, rigor: 1, openness: 0, stability: 0, boundary: 0 },
        status: "admitted" as const,
        evidence: 9,
      },
    ];
    const { store } = makeStore({ listSoulTraitLabels: async () => labels });
    const card = await assembleSoulCard({
      store,
      tenant: TENANT,
      now: NOW,
      readAgentProfile: async () => ({ name: "青禾", traits: [{ label: "严谨", weight: 0.6 }] }),
    });
    const glosses = card.labels.map((l) => l.gloss ?? "");
    expect(glosses).toContain("库里改过的注解：先验再信。");
    // 「较真」不在种子词表里：这条注解能出现，只可能来自库行。
    expect(glosses).toContain("对细节反复核对，不肯放过。");
    expect(glosses).not.toContain(SEED_LABELS.find((s) => s.label === "严谨")!.gloss);
  });

  it("非声明的自生长标签仍被证据门拦住（evidence<3 不进 labels）", async () => {
    const rows = seedLabelRows(SEED_LABELS, NOW, { declared: ["严谨"] }).map((r) =>
      r.label === "严谨" ? { ...r, evidence: 0 } : r,
    );
    const { store } = makeStore({
      listSoulTraitLabels: async () => rows.map((r) => (r.label === "冷淡" ? { ...r, evidence: 0 } : r)),
      readSoulTraitState: async () => ({
        state: seedStateFromSeeds([{ label: "严谨", weight: 0.6 }]),
        seedState: seedStateFromSeeds([{ label: "严谨", weight: 0.6 }]),
        updatedAt: NOW,
      }),
    });
    const card = await assembleSoulCard({
      store,
      tenant: TENANT,
      now: NOW,
      readAgentProfile: async () => ({ name: "青禾", traits: [{ label: "严谨", weight: 0.6 }] }),
    });
    expect(card.labels.map((l) => l.label)).toContain("严谨");
    expect(card.labels.map((l) => l.label)).not.toContain("冷淡");
  });

  it("纯读不落快照；persist 且内容未变不追加", async () => {
    const { store, writes } = makeStore();
    await assembleSoulCard({ store, tenant: TENANT, now: NOW, persist: false });
    expect(writes).toHaveLength(0);

    const first = await assembleSoulCard({ store, tenant: TENANT, now: NOW, persist: true });
    expect(writes).toHaveLength(1);
    expect(first.dirty).toBe(true);

    // 第二次：把上一版当已存快照喂回，内容未变 → 不写。
    const payload = (writes[0] as { payloadJson: string }).payloadJson;
    const again = makeStore({
      readLastSoulSnapshot: async () => ({
        ts: NOW,
        content_hash: first.hash,
        payload_json: payload,
        trigger: "soul_tick",
        version: first.version,
      }),
    });
    const second = await assembleSoulCard({ store: again.store, tenant: TENANT, now: NOW, persist: true });
    expect(second.dirty).toBe(false);
    expect(second.hash).toBe(first.hash);
    expect(again.writes).toHaveLength(0);
    // 未写快照就不涨版本：返回的 version 必须与库里那条快照的 version 对齐，
    // 否则调用方拿到 persistedVersion+1、下一次 GET 又退回旧值。
    const persistedVersion = first.version;
    expect(second.version).toBe(persistedVersion);
    expect(writes).toHaveLength(1);
    const written = JSON.parse((writes[0] as { payloadJson: string }).payloadJson) as { version: number };
    expect(written.version).toBe(second.version);
  });

  it("persist=true 且内容未变：不涨版本、不写快照，返回 version 与库内一致", async () => {
    const { store, writes } = makeStore();
    const first = await assembleSoulCard({ store, tenant: TENANT, now: NOW, persist: true });
    expect(writes).toHaveLength(1);
    const payload = (writes[0] as { payloadJson: string }).payloadJson;

    // 库里已有一条 version=9 的快照，内容与本轮渲染完全一致。
    const again = makeStore({
      readLastSoulSnapshot: async () => ({
        ts: NOW,
        content_hash: first.hash,
        payload_json: payload,
        trigger: "soul_tick",
        version: 9,
      }),
    });
    const second = await assembleSoulCard({ store: again.store, tenant: TENANT, now: NOW, persist: true });
    expect(second.dirty).toBe(false);
    expect(second.version).toBe(9);
    expect(again.writes).toHaveLength(0);

    // 纯读同样不涨版本。
    const third = await assembleSoulCard({ store: again.store, tenant: TENANT, now: NOW, persist: false });
    expect(third.version).toBe(9);
  });

  /**
   * P2（2026-11-24）：生活块回落到 soul_agent_life 的观察层。
   *
   * 生产上 meta_agent_persona 的 likes/dislikes/routine 三栏一直是空串（面板没人填），
   * 生活块于是只剩载体两行。观察层是模型从她自己说过的话里归纳的，只在设定栏为空时补位——
   * 这一段锁「读面真的接进卡了」与「设定优先」两件事。
   */
  it("设定三栏为空时，生活块用 soul_agent_life 的观察行补位", async () => {
    const { store } = makeStore({
      listSoulAgentLife: async () => [
        { life_id: "l1", team_id: "t1", user_id: "u1", agent_id: "a1", field: "likes", statement: "白米饭配热汤", confidence: 0.9, evidence_event_ids_json: "[]", status: "active", created_at: NOW, updated_at: NOW },
        { life_id: "l2", team_id: "t1", user_id: "u1", agent_id: "a1", field: "dislikes", statement: "被催着做决定", confidence: 0.6, evidence_event_ids_json: "[]", status: "active", created_at: NOW, updated_at: NOW },
      ],
    });
    const card = await assembleSoulCard({
      store,
      tenant: TENANT,
      now: NOW,
      readAgentProfile: async () => ({ name: "青禾" }),
    });
    // 卡面只留 who/relation/redline 三段（ADR-0030 D2），生活块的正文在 blocks 里核。
    expect(blockOf(card, "life")).toContain("我最喜欢白米饭配热汤");
    expect(blockOf(card, "life")).toContain("我受不了被催着做决定");
  });

  it("设定三栏有内容时不采观察层（推断不盖过本人）", async () => {
    const { store } = makeStore({
      listSoulAgentLife: async () => [
        { life_id: "l1", team_id: "t1", user_id: "u1", agent_id: "a1", field: "likes", statement: "追剧到半夜", confidence: 0.9, evidence_event_ids_json: "[]", status: "active", created_at: NOW, updated_at: NOW },
      ],
    });
    const card = await assembleSoulCard({
      store,
      tenant: TENANT,
      now: NOW,
      readAgentProfile: async () => ({ name: "青禾", likes: "白米饭，最爱没有之一" }),
    });
    expect(blockOf(card, "life")).toContain("我最喜欢白米饭，最爱没有之一");
    expect(blockOf(card, "life")).not.toContain("追剧到半夜");
  });

  it("读 soul_agent_life 报错不阻断卡（整卡照出，只是不补生活行）", async () => {
    const { store } = makeStore({
      listSoulAgentLife: async () => {
        throw new Error("db down");
      },
    });
    const card = await assembleSoulCard({
      store,
      tenant: TENANT,
      now: NOW,
      readAgentProfile: async () => ({ name: "青禾" }),
    });
    expect(card.text).toContain("青禾");
    expect(card.text).not.toContain("我最喜欢");
  });

  it("表单读失败不阻断卡（降级为只有观察层）", async () => {
    const { store } = makeStore();
    const card = await assembleSoulCard({
      store,
      tenant: TENANT,
      now: NOW,
      readAgentProfile: async () => {
        throw new Error("metadata down");
      },
    });
    expect(card.text).toContain("别替我猜");
    // 表单没给特质时退回 seedState（严谨+直接），labels 仍非空——判据 10 的载体不能空。
    expect(card.seeded).toBe(true);
  });

  it("表单特质在无漂移状态时也进 labels（D3 左栏）", async () => {
    const { store } = makeStore({
      readSoulTraitState: async () => null,
    });
    const card = await assembleSoulCard({
      store,
      tenant: TENANT,
      now: NOW,
      readAgentProfile: async () => ({ traits: [{ label: "好奇", weight: 1 }] }),
    });
    expect(card.seeded).toBe(true);
    expect(card.labels.length).toBeGreaterThan(0);
  });

  it("通道 B：心境 + 未完的事 ≤400 字符、≤3 条", async () => {
    const { store } = makeStore();
    const turn = await assembleSoulTurn({ store, tenant: TENANT });
    expect(turn.openLoops).toHaveLength(2);
    expect(turn.text.length).toBeLessThanOrEqual(400);
    expect(turn.text).toContain("近期心境");
    expect(turn.text).toContain("把 S8 的 journal 字段补齐");
    expect(turn.text).not.toContain("权重");
  });

  it("在往哪儿使劲：库里有通过门禁的 desire 时，尾巴印出方向（ADR-0041 生产接线）", async () => {
    const { store } = makeStore({
      listSoulGoals: async () => [
        ({
          goal_id: "d1",
          team_id: "t1",
          user_id: "u1",
          agent_id: "a1",
          owner: "user",
          kind: "desire",
          title: "我想学做手擀面",
          status: "active",
          source_event_id: "e1",
          valid_from: NOW,
          created_at: NOW,
          updated_at: NOW,
        } as unknown) as never,
      ],
    });
    const turn = await assembleSoulTurn({ store, tenant: TENANT, now: NOW });
    expect(turn.text).toContain("在往哪儿使劲：我想学做手擀面");
  });

  it("在往哪儿使劲：读目标失败时整行不写（fail-open，不影响心境）", async () => {
    const { store } = makeStore({
      listSoulGoals: async () => {
        throw new Error("goals down");
      },
    });
    const turn = await assembleSoulTurn({ store, tenant: TENANT, now: NOW });
    expect(turn.text).not.toContain("在往哪儿使劲");
    expect(turn.text).toContain("近期心境");
  });

  /**
   * W1（ADR-0033）：性格不再由卡或尾巴渲染「六轴数值 + 综合结论」，
   * 改成每轮从事件池给她自己最近的行为原话 + 时刻（用户 m01467：注入面只给数据与时点）。
   */
  it("通道 B：每轮现渲染的行为事实节（只给带时刻的原话，没有轴值与综合结论）", async () => {
    const { store } = makeStore({
      listSoulEpisodes: async () => [
        {
          episodeId: "ep-1",
          at: "2026-11-06T09:20:00",
          day: "2026-11-06",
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
    });
    const turn = await assembleSoulTurn({ store, tenant: TENANT, now: NOW });
    const behavior = turn.sections?.behavior ?? "";
    expect(behavior).toContain("## 【你最近是怎么做的】");
    expect(behavior).toContain("11-06 09:20");
    expect(behavior).toContain("你：我先跑了一遍复现");
    // A1：低分辨率结论不再进注入面（数值、综合判断都算结论）。
    expect(behavior).not.toContain("综合分析性格");
    expect(behavior).not.toMatch(/\d\.\d{2}/u);
    // 与 400 字尾巴分开：尾巴里不该再出现行为节标题。
    expect(turn.text).not.toContain("## 【你最近是怎么做的】");
  });

  it("通道 B：事件池为空时行为节是空串，不编造（fail-open）", async () => {
    const { store } = makeStore({
      readSoulTraitState: async () => {
        throw new Error("db down");
      },
      listSoulTraitLabels: async () => {
        throw new Error("db down");
      },
    });
    const turn = await assembleSoulTurn({ store, tenant: TENANT, now: NOW });
    expect(turn.text).toContain("近期心境");
    // 没有事件就什么都不写——空节比编一句「你很严谨」安全（整节缺省，不是空串占位）。
    expect(turn.sections).toBeUndefined();
  });
/**
   * W6（ADR-0038）：blend 有读侧没写侧，生产从未写出第二条在场情绪。
   * 这条钉住「写侧真的接上了」：同批读数里第二强的那条进 mood.blend，renders 成复合名。
   */
  it("通道 B：主情绪之外还有一条在场读数时，心境写成复合（blend 有真来源）", async () => {
    const live = {
      valence: -0.3,
      arousal: 0.5,
      baselineValence: 0,
      baselineArousal: 0.3,
      sampleCount: 7,
      updatedAt: "2026-11-07T11:50:00.000Z",
      emotionLabel: "愧疚",
      emotionObject: "假绿",
      emotionIntensity: 0.8,
      emotionAt: "2026-11-07T11:50:00.000Z",
    };
    const readings = async () => [
      { episodeId: "e1", at: "2026-11-07T11:50:00.000Z", appraisedAt: "2026-11-07T11:50:00.000Z", object: "假绿", label: "愧疚", valence: -0.8, arousal: 0.6 },
      { episodeId: "e2", at: "2026-11-07T11:30:00.000Z", appraisedAt: "2026-11-07T11:30:00.000Z", object: "假绿", label: "着急", valence: 0.5, arousal: 0.7 },
    ];
    const withBlend = makeStore({ readSoulState: async () => live, listSoulEmotions: readings });
    const turn = await assembleSoulTurn({ store: withBlend.store, tenant: TENANT, now: NOW });
    expect(turn.text).toContain("愧疚里带着着急（懊恼）");
    // 读不到同批读数时只报一条——不靠猜补出「带着」。
    const noReadings = makeStore({ readSoulState: async () => live });
    const solo = await assembleSoulTurn({ store: noReadings.store, tenant: TENANT, now: NOW });
    expect(solo.text).not.toContain("里带着");
  });
  it("通道 B：没有存活情绪时也有一行底子（判据 10）", async () => {
    const { store } = makeStore({
      readSoulState: async () => ({
        valence: 0,
        arousal: 0.3,
        baselineValence: 0,
        baselineArousal: 0.3,
        sampleCount: 12,
        updatedAt: NOW,
      }),
      listSoulPromises: async () => [],
    });
    const turn = await assembleSoulTurn({ store, tenant: TENANT });
    expect(turn.text).toContain("底子");
    expect(turn.openLoops).toHaveLength(0);
    expect(turn.text).not.toContain("未完的事");
  });

  it("通道 B：心境与 soul_mood_state 同源、按半衰期衰减（A2 攻击A3 收敛）", async () => {
    // 生产实测过的现场：soul_state（L1 rollup 的最后一轮读数）说 +0.2，
    // soul_mood_state（慢心境）说 -0.8，旧实现按前者写字 → 文本与 state.mood 两个答案。
    const { store } = makeStore({
      readSoulState: async () => ({
        valence: 0.2,
        arousal: 0.3,
        baselineValence: 0,
        baselineArousal: 0.3,
        sampleCount: 12,
        updatedAt: NOW,
      }),
      readSoulMoodState: async () => ({
        valence: -0.8,
        arousal: 0.6,
        half_life_hours: 48,
        updated_at: NOW,
      }),
      listSoulPromises: async () => [],
    });
    const fresh = await assembleSoulTurn({ store, tenant: TENANT, now: NOW });
    const again = await assembleSoulTurn({ store, tenant: TENANT, now: NOW });
    // 同源：文本必须按 mood_state（-0.8 → 很沉），不能按 soul_state 说「积极」。
    expect(fresh.text).toContain("沉");
    expect(fresh.text).not.toContain("积极");
    // 确定性：同一时刻、同一状态两次装配逐字节相同（不是随机数）。
    expect(again.text).toBe(fresh.text);
    // 两个半衰期后（96h）：偏离 -0.8 → -0.2，落在 0.1~0.25 档 → 文本真的变了（衰减可判读）。
    const later = await assembleSoulTurn({ store, tenant: TENANT, now: "2026-11-11T12:00:00.000Z" });
    expect(later.text).not.toBe(fresh.text);
    expect(later.text).toContain("略偏沉");
    // 过 6 个半衰期（288h）：旧心境不冒充「现在」，只留中性底色。
    const stale = await assembleSoulTurn({ store, tenant: TENANT, now: "2026-11-19T12:00:00.000Z" });
    expect(stale.text).toContain("底子平静");
  });

  it("卡：心境与 soul_mood_state 同源（A2 D2 卡侧收敛）", async () => {
    // 旧实现卡侧直接读 soul_state.valence 算偏离，尾巴读 soul_mood_state——分叉时一张卡
    // 上说「比基线偏积极」、尾巴说「底子很沉」。与尾巴同源后两个通道只有一个答案。
    const { store } = makeStore({
      readSoulState: async () => ({
        valence: 0.6,
        arousal: 0.3,
        baselineValence: 0,
        baselineArousal: 0.3,
        sampleCount: 12,
        updatedAt: NOW,
      }),
      readSoulMoodState: async () => ({
        valence: -0.8,
        arousal: 0.6,
        half_life_hours: 48,
        updated_at: NOW,
      }),
      listSoulPromises: async () => [],
    });
    const card = await assembleSoulCard({ store, tenant: TENANT, now: NOW });
    // 现在段按 mood_state（-0.8，偏离基线 -0.8）→ 沉；不得沿用 soul_state 的 +0.6 说积极。
    expect(blockOf(card, "now")).toContain("偏沉");
    expect(blockOf(card, "now")).not.toContain("略偏积极");
    expect(blockOf(card, "now")).not.toContain("偏积极");
    // 卡面不再写心境（ADR-0030 D2/D3：心境只走每轮尾巴）。
    expect(card.text).not.toContain("偏沉");
    // 144h（三个半衰期）后偏离只剩 -0.1，越过 BAND_ENTER=0.15 的滞回带 → 档位真的变化
    //（衰减可判读，不是写死的；96h 时偏离仍 -0.2，还在带外，文本不变是滞回本身）。
    const later = await assembleSoulCard({ store, tenant: TENANT, now: "2026-11-13T12:00:00.000Z" });
    expect(blockOf(later, "now")).not.toBe(blockOf(card, "now"));
    expect(blockOf(later, "now")).toContain("还算稳");
  });

  it("卡：空 tick 回填的心境强度仍在门槛之上 → 「现在」段照样写情绪行（A2 Round40）", async () => {
    // 与 worker 侧配对：空 tick 不再把 intensity 写成 0，而是按半衰期衰减后落库。
    // 这一例钉住读侧的下半段——回填之后的强度必须真的能过卡侧门（intensity>0.01），
    // 否则写侧修好了、卡上还是什么都不说。
    const { store } = makeStore({
      readSoulState: async () => ({
        valence: -0.5,
        arousal: 0.3,
        baselineValence: 0,
        baselineArousal: 0.3,
        sampleCount: 12,
        updatedAt: NOW,
      }),
      readSoulMoodState: async () => ({
        label: "不安",
        valence: -0.5,
        arousal: 0.4,
        intensity: 0.4,
        half_life_hours: 48,
        updated_at: NOW,
      }),
      listSoulPromises: async () => [],
    });
    const card = await assembleSoulCard({ store, tenant: TENANT, now: NOW });
    expect(blockOf(card, "now")).toContain("心里那点");
    expect(blockOf(card, "now")).toContain("还在");
  });

  it("卡：强度淡到门槛以下就不再写情绪行——回填不是永不消失（A2 Round40 反面）", async () => {
    const { store } = makeStore({
      readSoulState: async () => ({
        valence: -0.05,
        arousal: 0.3,
        baselineValence: 0,
        baselineArousal: 0.3,
        sampleCount: 12,
        updatedAt: NOW,
      }),
      readSoulMoodState: async () => ({
        label: "不安",
        valence: -0.05,
        arousal: 0.3,
        intensity: 0.005,
        half_life_hours: 48,
        updated_at: NOW,
      }),
      listSoulPromises: async () => [],
    });
    const card = await assembleSoulCard({ store, tenant: TENANT, now: NOW });
    expect(blockOf(card, "now")).not.toContain("心里那点");
  });

  // ADR-0032 收口：卡与尾巴都只读 soul_mood_state.label 这一个源，不再按 (valence - baseline)
  // 派生档位名——那是第二个标签源（r7a2 生产同秒实测：卡印「意外」、尾印「平静」）。
  // 自由文本标签（ADR-0031 D2）不在代码里改写；偏离由「比基线」那行承担，标签只说此刻是什么情绪。
  it("卡与尾巴同源：都读落库标签，不再派生档位名（ADR-0032）", async () => {
    const { store } = makeStore({
      readSoulState: async () => ({
        valence: 0.05,
        arousal: 0.3,
        baselineValence: 0.05,
        baselineArousal: 0.3,
        sampleCount: 12,
        updatedAt: NOW,
      }),
      // 落库名是「意外」（词表外，极性判不出），衰减后 dv = +0.038 < 0.10 → 派生档位是「平静」。
      readSoulMoodState: async () => ({
        valence: 0.088,
        arousal: 0.5,
        half_life_hours: 48,
        updated_at: NOW,
        label: "意外",
        intensity: 0.6,
      }),
      listSoulPromises: async () => [],
    });
    const card = await assembleSoulCard({ store, tenant: TENANT, now: NOW });
    const turn = await assembleTurnState({ store, tenant: TENANT, now: NOW });
    // 同源：两通道对「现在什么心境」只有一个答案——落库的「意外」。
    expect(blockOf(card, "now")).toContain("心里那点意外还在");
    expect(turn.mood.label).toBe("意外");
    // 反面：落库名与偏离同向（沉 + 失望）时原样保留，不回退成档位词。
    const deep = makeStore({
      readSoulState: async () => ({
        valence: 0.5,
        arousal: 0.3,
        baselineValence: 0.5,
        baselineArousal: 0.3,
        sampleCount: 12,
        updatedAt: NOW,
      }),
      readSoulMoodState: async () => ({
        valence: 0.2,
        arousal: 0.5,
        half_life_hours: 48,
        updated_at: NOW,
        label: "失望",
        intensity: 0.6,
      }),
      listSoulPromises: async () => [],
    });
    const deepCard = await assembleSoulCard({ store: deep.store, tenant: TENANT, now: NOW });
    expect(blockOf(deepCard, "now")).toContain("失望");
  });

  it("通道 B：情绪强度归零/已过期，不再写「正在消退」（A2）", async () => {
    const { store } = makeStore({
      readSoulState: async () => ({
        valence: 0,
        arousal: 0.3,
        baselineValence: 0,
        baselineArousal: 0.3,
        sampleCount: 12,
        updatedAt: "2026-10-20T00:00:00.000Z",
        emotionLabel: "不安",
        emotionObject: "上线",
        emotionIntensity: null,
        emotionAt: "2026-10-20T00:00:00.000Z",
      }),
      listSoulPromises: async () => [],
    });
    const turn = await assembleSoulTurn({ store, tenant: TENANT, now: NOW });
    expect(turn.text).not.toContain("不安");
    expect(turn.text).not.toContain("正在消退");
  });

  it("通道 B：活着的新情绪仍然进尾巴（A2 的反面）", async () => {
    const { store } = makeStore({
      readSoulState: async () => ({
        valence: 0,
        arousal: 0.3,
        baselineValence: 0,
        baselineArousal: 0.3,
        sampleCount: 12,
        updatedAt: "2026-11-07T11:50:00.000Z",
        emotionLabel: "不安",
        emotionObject: "上线",
        emotionIntensity: 0.8,
        emotionAt: "2026-11-07T11:50:00.000Z",
      }),
      listSoulPromises: async () => [],
    });
    const turn = await assembleSoulTurn({ store, tenant: TENANT, now: NOW });
    // 活着的情绪渲染成「因为「上线」…」，标签只作投影（emotion.ts 的 suffix 规则）。
    expect(turn.text).toContain("上线");
  });

  it("卡：过期即时情绪不进卡（A2）", async () => {
    const { store } = makeStore({
      readSoulState: async () => ({
        valence: 0,
        arousal: 0.3,
        baselineValence: 0,
        baselineArousal: 0.3,
        sampleCount: 12,
        updatedAt: "2026-10-20T00:00:00.000Z",
        emotionLabel: "不安",
        emotionObject: "上线",
        emotionIntensity: 0.8,
        emotionAt: "2026-10-20T00:00:00.000Z",
      }),
    });
    const card = await assembleSoulCard({ store, tenant: TENANT, now: NOW });
    expect(card.text).not.toContain("不安");
  });


describe("A4r4 缺陷 C：同一栏并行多行必须确定性收敛", () => {
  const profileItem = (
    field: string,
    text: string,
    over: Partial<PersonaItem> = {},
    personKey = "pk-1",
  ): PersonaItem =>
    item({
      layer: "human",
      text,
      meta: { source: "person_profile", person: { key: personKey, displayName: "何晨" }, profileField: field },
      ...over,
    });

  it("同一栏两条：留 updatedAt 较新的那条，并自陈冲突字段", () => {
    const older = profileItem("focus", "近况：对灵魂记忆系统出具对抗审查结论 FAIL", {
      itemId: "i-old",
      updatedAt: "2026-11-22T13:14:47.237Z",
      validFrom: "2026-11-22T13:14:47.237Z",
    });
    const newer = profileItem("focus", "近况：等主人重装完再起 rerunFrom=triage", {
      itemId: "i-new",
      updatedAt: "2026-11-22T18:26:00.174Z",
      validFrom: "2026-11-22T18:26:00.174Z",
    });
    const { items, conflicts } = dedupeProfileFields([older, newer]);
    expect(items).toHaveLength(1);
    expect(items[0]!.itemId).toBe("i-new");
    expect(conflicts).toEqual(["focus"]);
  });

  it("updatedAt 打平（生产 role 两条同刻）：比 validFrom，再打平比 itemId —— 与传入顺序无关", () => {
    const a = profileItem("role", "身份：甲", { itemId: "i-aaa", updatedAt: "2026-11-21T18:26:00.174Z", validFrom: "2026-11-21T18:26:00.174Z" });
    const b = profileItem("role", "身份：乙", { itemId: "i-bbb", updatedAt: "2026-11-21T18:26:00.174Z", validFrom: "2026-11-21T18:26:00.174Z" });
    expect(dedupeProfileFields([a, b]).items[0]!.itemId).toBe("i-aaa");
    expect(dedupeProfileFields([b, a]).items[0]!.itemId).toBe("i-aaa");

    const c = profileItem("role", "身份：丙", { itemId: "i-ccc", updatedAt: "2026-11-21T18:26:00.174Z", validFrom: "2026-11-20T00:00:00.000Z" });
    const d = profileItem("role", "身份：丁", { itemId: "i-ddd", updatedAt: "2026-11-21T18:26:00.174Z", validFrom: "2026-11-19T00:00:00.000Z" });
    expect(dedupeProfileFields([d, c]).items[0]!.itemId).toBe("i-ccc");
  });

  it("不同 person 的同名字段各留一条；没有 profileField 的行原样保留", () => {
    const mine = profileItem("focus", "近况：甲", { itemId: "i-1" }, "pk-1");
    const other = profileItem("focus", "近况：乙", { itemId: "i-2" }, "pk-2");
    const plain = item({ layer: "human", text: "我说话不采信回执，逐项亲手复验团队产出", itemId: "i-3" });
    const { items, conflicts } = dedupeProfileFields([mine, other, plain]);
    expect(items.map((i) => i.itemId).sort()).toEqual(["i-1", "i-2", "i-3"]);
    expect(conflicts).toEqual([]);
  });

  it("冲突要进卡自己的 warnings（不许静默挑一条）", async () => {
    const focusA = profileItem("focus", "近况：对灵魂记忆系统出具对抗审查结论 FAIL", { itemId: "i-old", updatedAt: "2026-11-22T13:14:47.237Z" });
    const focusB = profileItem("focus", "近况：等主人重装完再起 rerunFrom=triage", { itemId: "i-new", updatedAt: "2026-11-22T18:26:00.174Z" });
    const { store } = makeStore({ listSoulPersona: async () => [focusA, focusB] });
    const card = await assembleSoulCard({ store, tenant: TENANT, now: NOW });
    expect(card.warnings.some((w) => w.startsWith("profile_field_conflict:focus"))).toBe(true);
  });
});

  it("层条目：只取 active/degraded，最近的在前，去重并截断 12 行", () => {
    const items: PersonaItem[] = [
      item({ layer: "human", text: "旧偏好", lastEvidenceAt: "2026-11-01T00:00:00.000Z" }),
      item({ layer: "human", text: "旧偏好", lastEvidenceAt: "2026-11-01T00:00:00.000Z" }),
      item({ layer: "human", text: "已冻结的", state: "frozen", lastEvidenceAt: "2026-11-07T11:00:00.000Z" }),
      item({ layer: "human", text: "新偏好", lastEvidenceAt: "2026-11-07T10:00:00.000Z" }),
    ];
    const lines = cardLinesFromItems(items, ["human"]);
    expect(lines).toEqual(["新偏好", "旧偏好"]);
  });

  it("A1（r7a1）：现行(active) 必须先于退场中(degraded)——证据多的旧行不得压住刚长出的结论", () => {
    // 生产实测形状：两条 degraded 老行各带 5-6 条证据（一条关系聊六轮就是 6 条），
    // 三条带「后来补上了」的新 active 只带 1-2 条 → 旧实现按证据条数排，新行结构上永远追不上。
    const items: PersonaItem[] = [
      item({
        layer: "relationship",
        text: "用户对我的要求：「改掉那段渲染」——这条我还没做到",
        state: "degraded",
        weight: 0.42,
        evidenceIds: ["l0-1", "l0-2", "l0-3", "l0-4", "l0-5", "l0-6"],
        lastEvidenceAt: "2026-11-09T00:00:00.000Z",
      }),
      item({
        layer: "relationship",
        text: "用户对我的要求：「这不对」——我当场顶了回去；后来补上了：回归报告已补真机列",
        state: "active",
        weight: 0.8,
        evidenceIds: ["l0-9"],
        lastEvidenceAt: "2026-11-20T14:36:00.000Z",
      }),
    ];
    const lines = cardLinesFromItems(items, ["relationship"]);
    expect(lines[0]).toContain("后来补上了");
    expect(lines[1]).toContain("还没做到");
  });

  it("上一版 payload 不是 persona-card 时当作没有上一版", () => {
    expect(previousAnchorOf("随便一段没有锚句的正文")).toBeUndefined();
  expect(previousAnchorOf("比基线偏轻，更活一点。")).toEqual({ tone: "偏轻", energy: "更活一点" });
  expect(previousAnchorOf("比基线还算稳，松紧和平时差不多。")).toEqual({ tone: "还算稳", energy: "松紧和平时差不多" });
  expect(parsePreviousCard({ ts: NOW, content_hash: "h", payload_json: JSON.stringify({ slots: [] }), trigger: "layout" })).toBeNull();
    expect(
      parsePreviousCard({
        ts: NOW,
        content_hash: "h",
        payload_json: JSON.stringify({ kind: "persona-card", version: 3, hash: "abc", text: "t", chars: 1, acts: {}, labels: [], warnings: [], signature: "s" }),
        trigger: "soul_tick",
        version: 3,
      })?.version,
    ).toBe(3);
  });
});

/**
 * task-27/A1（2026-11-07）：名字只认声明。
 * 原来的「观察级」——从 L1 里用 `我叫X / 叫我X / 我的名字是X` 猜 agent 名字——已删除：
 * 生产 agt-bbr29z58s2 把 assistant 解释正则的正文当成自述，卡上凭空出现一个名字。
 * 现在：声明 → declared；没有声明 → 骨架「（未命名）」+ warning，绝不从对话里推断。
 */
describe("名字只认声明（task-27/A1）", () => {
  it("声明级：profile.name 直接渲染，nameSource=declared，不读 L1", async () => {
    const l0 = vi.fn(async () => [{ role: "assistant", message_text: "我叫小何" }]);
    const { store } = makeStore({ recentL0Messages: l0 });
    const card = await assembleSoulCard({
      store,
      tenant: TENANT,
      readAgentProfile: async () => ({ name: "何晨" }),
    });
    expect(card.text).toContain("何晨");
    expect(card.meta.nameSource).toBe("declared");
    expect(card.warnings.join("|")).not.toContain("名称为空");
    expect(l0).not.toHaveBeenCalled();
  });

  it("没有声明时不再从对话猜名字：assistant 说「我的名字是阿墨」也不算", async () => {
    const { store } = makeStore({
      recentL0Messages: async () => [
        { role: "assistant", message_text: "我叫小何，以后就按这个来。" },
        { role: "assistant", message_text: "记得，我的名字是阿墨。" },
      ],
    });
    const card = await assembleSoulCard({ store, tenant: TENANT, readAgentProfile: async () => null });
    // 关键：一条「匹配到正则」的正文不能变成身份。
    expect(card.text).not.toContain("阿墨");
    expect(card.text).not.toContain("小何");
    // A1r7（2026-11-23）：不猜名字之外，也不再渲染「（未命名）」占位——名字为空就不给名字行。
    expect(card.text).not.toContain("（未命名）");
    expect(card.meta.nameSource).toBe("skeleton");
    expect(card.warnings.join("|")).toContain("名称为空");
  });

  it("骨架级：没有声明 → 不给名字行（不渲染「（未命名）」占位），warning 保留", async () => {
    const { store } = makeStore({});
    const card = await assembleSoulCard({ store, tenant: TENANT, readAgentProfile: async () => null });
    expect(card.text).not.toContain("（未命名）");
    expect(card.meta.nameSource).toBe("skeleton");
    expect(card.warnings.join("|")).toContain("名称为空");
  });

  it("nameSource 写进卡快照 meta（可审计），不进注入正文；只可能是 declared/skeleton", async () => {
    const { store, writes } = makeStore({});
    await assembleSoulCard({ store, tenant: TENANT, readAgentProfile: async () => null, persist: true });
    expect(writes).toHaveLength(1);
    const payload = JSON.parse(String((writes[0] as { payloadJson: string }).payloadJson));
    expect(payload.meta).toEqual({ nameSource: "skeleton" });
    expect(payload.text).not.toContain("nameSource");
  });
});
describe("soul card service：快照要能归因到漂移输入", () => {
  it("persist 落行带 6 轴、标签投影与受控 reasonCode（不是只有卡文本）", async () => {
    const { store, writes } = makeStore();
    await assembleSoulCard({ store, tenant: TENANT, now: NOW, persist: true });
    const snap = writes[0] as { reasonCode?: string; payloadJson?: string; slotsJson?: string };
    expect(snap.reasonCode).toBe("render");
    const payload = JSON.parse(String(snap.payloadJson)) as { traits?: Record<string, number>; traitLabels?: unknown[] };
    expect(Object.keys(payload.traits ?? {}).length).toBeGreaterThan(0);
    expect(Array.isArray(payload.traitLabels)).toBe(true);
    const slots = JSON.parse(String(snap.slotsJson)) as { traits?: Record<string, number>; labels?: unknown[] };
    expect(Object.keys(slots.traits ?? {}).length).toBeGreaterThan(0);
    expect(Array.isArray(slots.labels)).toBe(true);
  });

  // R24-1：快照要能指回「哪条输入」。旧 payload 只有 traits/标签投影与按块的 evidenceIds，
  // 追不到「本轮渲染用了哪些人格条目、最近一次漂移拿什么锚投的票」。
  it("payload.provenance 逐条给出 itemId/evidenceIds，并带 lastDrift 的锚 id", async () => {
    const { store, writes } = makeStore({
      listSoulPersona: async () => [
        item({
          layer: "identity",
          text: "我站在「先跑一遍真的」这边：宁可多跑一遍，也不凭印象",
          evidenceIds: ["ep-1", "ep-2"],
          meta: {
            lastDrift: {
              score: 0.42,
              track: "judgment",
              verdict: "watch",
              at: NOW,
              method: "embedding",
              anchorKey: "abc123",
              anchorIds: ["l1-a", "l1-b"],
            },
          },
        }),
        item({ layer: "human", text: "他习惯先看证据再听结论" }),
      ],
    });
    await assembleSoulCard({ store, tenant: TENANT, now: NOW, persist: true });
    const payload = JSON.parse(String((writes[0] as { payloadJson: string }).payloadJson)) as {
      provenance?: { render?: Record<string, unknown>; items?: Array<Record<string, unknown>> };
    };
    const prov = payload.provenance;
    expect(typeof prov?.render?.hash).toBe("string");
    expect(prov?.render?.version).toBe(1);
    const rows = prov?.items ?? [];
    const identity = rows.find((r) => r.layer === "identity");
    expect(String(identity?.itemId ?? "")).toMatch(/^identity:|^i-identity-/);
    expect(identity?.evidenceIds).toEqual(["ep-1", "ep-2"]);
    expect((identity?.drift as { anchorIds?: string[] } | undefined)?.anchorIds).toEqual(["l1-a", "l1-b"]);
    // 没有 lastDrift 的行不带 drift 键：不留一个空对象冒充「漂移过」。
    const human = rows.find((r) => r.layer === "human");
    expect(human).toBeTruthy();
    expect(human && "drift" in human).toBe(false);
  });

  // A1（2026-11-20）：账本只记迁移、lastDrift 每次投票都写，快照透的又是 lastDrift ——
  // 读的人看到 drift 就会以为「账本里一定有对应行」（生产实测 88 条带 lastDrift 的行里 41 条对不上）。
  // drifted 不清空是为了保留「投过票」的可复核性，所以必须把「这次投票是否真落账」也写进快照。
  it("A1（2026-11-20）：lastDrift.migrated 透进快照 provenance", async () => {
    const mk = (id: string, migrated: boolean | undefined): PersonaItem => ({
      itemId: id,
      layer: "identity",
      text: "我站在「先跑一遍真的」这边：宁可多跑一遍，也不凭印象",
      state: "active",
      weight: 0.7,
      evidenceIds: ["e1"],
      evidenceDays: ["2026-11-06"],
      evidenceOrigins: ["episode"],
      createdAt: NOW,
      updatedAt: NOW,
      lastEvidenceAt: NOW,
      meta: {
        lastDrift: {
          score: 0.42,
          track: "judgment",
          verdict: "ok",
          at: NOW,
          method: "embedding",
          anchorKey: "abc123",
          ...(migrated === undefined ? {} : { migrated }),
        },
      },
    });
    for (const [migrated, expected] of [[false, false], [true, true], [undefined, undefined]] as const) {
      const { store, writes } = makeStore({ listSoulPersona: async () => [mk(`identity:mig-${String(migrated)}`, migrated)] });
      await assembleSoulCard({ store, tenant: TENANT, now: NOW, persist: true });
      const payload = JSON.parse(String((writes[0] as { payloadJson: string }).payloadJson)) as {
        provenance?: { items?: Array<{ drift?: Record<string, unknown> }> };
      };
      const drift = payload.provenance?.items?.[0]?.drift;
      expect(drift, `migrated=${String(migrated)}`).toBeTruthy();
      expect(drift?.migrated, `migrated=${String(migrated)}`).toBe(expected);
      // migrated 只是新增一个布尔标记，原有字段一个都不能少。
      expect(drift?.anchorKey).toBe("abc123");
      expect(drift?.verdict).toBe("ok");
    }
  });

  // R29：出处超过 5 条时旧代码静默 slice(0,5)，读快照的人会以为这条事实只有 5 个出处
  // （r28c-a1 报「128 条 persona 里 63 条 evidenceIds>5 被静默截断」）。现在把总数显式写出来。
  it("payload.provenance 截断出处时标出总数（不多不少，未截断则不出键）", async () => {
    const many = Array.from({ length: 8 }, (_, i) => `ep-${i + 1}`);
    const { store, writes } = makeStore({
      listSoulPersona: async () => [
        item({ layer: "identity", text: "我站在「先跑一遍真的」这边：宁可多跑一遍，也不凭印象", evidenceIds: many }),
        item({ layer: "human", text: "他习惯先看证据再听结论", evidenceIds: ["ep-a", "ep-b"] }),
      ],
    });
    await assembleSoulCard({ store, tenant: TENANT, now: NOW, persist: true });
    const payload = JSON.parse(String((writes[0] as { payloadJson: string }).payloadJson)) as {
      provenance?: { items?: Array<Record<string, unknown>> };
    };
    const rows = payload.provenance?.items ?? [];
    const identity = rows.find((r) => r.layer === "identity");
    expect((identity?.evidenceIds as string[] | undefined)?.length).toBe(5);
    expect(identity?.evidenceTotal).toBe(8);
    const human = rows.find((r) => r.layer === "human");
    expect(human?.evidenceIds).toEqual(["ep-a", "ep-b"]);
    expect(human && "evidenceTotal" in human).toBe(false);
  });
});

describe("A1 Round7：同族句折叠与窗口稳定（复核 CP4/CP2）", () => {
  it("只换开头几个字的同族句被折叠，不相干的准则不折", () => {
    // 实测（.scratch/metric-probe.mjs）：Jaccard 0.50 / LCS 0.79
    expect(nearDuplicateText("自己跑过才算数，别人的转述不算", "亲跑出来的才算数，别人的转述不算")).toBe(true);
    // Jaccard 0.43 / LCS 0.82：句式改了、后半句照抄
    expect(
      nearDuplicateText("我先给结论或先说边界，把决定权递回去", "我句子短、先摆结论或边界，把决定权递回去"),
    ).toBe(true);
    // Jaccard 0.21 / LCS 0.80 / 10 字：短句靠 LCS 兜住
    expect(nearDuplicateText("不确定就说不确定，别猜", "不确定的事直接说不确定，不猜")).toBe(true);
    // 整体改写（Jaccard 0.08 / LCS 0.33）与不相干句子不折：词面判据抓不到重度改述，写进 docs §5.9 局限
    expect(nearDuplicateText("亲跑出来的才算数，别人的转述不算", "他点的每一处我都亲手跑过才算数")).toBe(false);
    expect(nearDuplicateText("生产库只读，不写", "客户那份文件一行不动")).toBe(false);
    expect(nearDuplicateText("短句", "短句改")).toBe(false);
  });

  it("否定翻转不算近同义：不替人承诺 ≠ 替人承诺（A1 Round19 CP5）", () => {
    expect(nearDuplicateText("不替人承诺", "替人承诺")).toBe(false);
    expect(nearDuplicateText("不替人承诺，不装作已确认", "替人承诺，装作已确认")).toBe(false);
    // 两侧否定标记数相同、只是换说法 → 仍应折叠（否则去重失效）
    expect(nearDuplicateText("不确定就说不确定，别猜", "不确定的事直接说不确定，不猜")).toBe(true);
  });

  it("frozen 的边界行照样进卡：红线不能因为冻结而消失", () => {
    const lines = cardLinesFromItems([item({ layer: "boundary", text: "不替人承诺，不装作已确认", state: "frozen" })], ["boundary"]);
    expect(lines).toEqual(["不替人承诺，不装作已确认"]);
  });

  it("冻结顺手写的 validTo 不能把红线拦掉：仅冻结（无 supersededBy）照样进卡（R32）", () => {
    // 生产实测：boundary 4 行全 state=frozen 且 validTo=冻结时刻（persona.ts 的 freezeItem 会写），
    // 只按 validTo 拦会让 blocks.boundaries 恒为 chars:0 / block_omitted:边界。
    const lines = cardLinesFromItems(
      [
        item({ layer: "boundary", text: "不碰没被点名的原文件", state: "frozen", validTo: "2026-11-11T18:40:53.819Z" }),
        item({ layer: "boundary", text: "不删我看不懂用途的东西", state: "frozen", validTo: "2026-11-17T11:02:45.319Z" }),
      ],
      ["boundary"],
    );
    expect(lines).toEqual(["不碰没被点名的原文件", "不删我看不懂用途的东西"]);
  });

  it("被结论合并取代的红线不进卡：有 supersededBy 就按失效期出局（替补已在卡上）", () => {
    const lines = cardLinesFromItems(
      [
        item({
          layer: "boundary",
          text: "旧红线（已被合并）",
          state: "frozen",
          validTo: "2026-11-11T18:40:53.819Z",
          supersededBy: "boundary:new",
        }),
        item({ layer: "boundary", text: "现行红线" }),
      ],
      ["boundary"],
    );
    expect(lines).toEqual(["现行红线"]);
  });

  it("带 validTo 的历史行不进卡：与 /v3/soul/person 的读侧同口径（A1 Round20）", () => {
    const lines = cardLinesFromItems(
      [
        item({ layer: "human", text: "已失效的近况", validTo: "2026-11-06T00:00:00.000Z" }),
        item({ layer: "human", text: "空失效期当没有", validTo: "  " }),
        item({ layer: "human", text: "现行近况" }),
      ],
      ["human"],
    );
    expect(lines).toEqual(["空失效期当没有", "现行近况"]);
  });

  it("窗口按证据条数排序：新铸一句挤不掉 4 条证据的老准则", () => {
    const lines = cardLinesFromItems(
      [
        item({ layer: "identity", text: "我宁可先跑一遍验证，也不把没验过的写成已验证", evidenceIds: ["e1"], lastEvidenceAt: "2026-11-07T11:00:00.000Z" }),
        item({ layer: "identity", text: "自己跑过才算数，转述不算", evidenceIds: ["e1", "e2", "e3", "e4"], lastEvidenceAt: "2026-10-01T00:00:00.000Z" }),
        item({ layer: "identity", text: "不确定就说不确定，别猜", evidenceIds: ["e1", "e2"], lastEvidenceAt: "2026-11-06T00:00:00.000Z" }),
      ],
      ["identity"],
    );
    expect(lines[0]).toBe("自己跑过才算数，转述不算");
    expect(lines[1]).toBe("不确定就说不确定，别猜");
    expect(lines[2]).toBe("我宁可先跑一遍验证，也不把没验过的写成已验证");
  });
});

describe("层级静默丢弃告警（layerSuppressionNotices，判据1/判据3 观测补口）", () => {
  it("整层被挡下时必须留名：human 生产实况（全部带 validTo 的真失效行）", () => {
    // 2026-11-20 复核后口径变了：声明层（boundary/values/narrative）的纯冻结不再被 validTo 拦（见下一个用例），
    // 但 human/identity/self/voice 这些「挣来的」层被冻或带 validTo 就是真失效，整层挡下时卡面必须留名，
    // 否则表现与「这一层本来就没内容」同形（block_omitted 只在整块无任何来源时才触发）。
    const items = [
      item({ layer: "human", text: "已失效的近况", validTo: "2026-11-18T02:52:57.145Z" }),
      item({ layer: "human", text: "旧近况一", state: "frozen", validTo: "2026-11-12T10:43:52.444Z" }),
      item({ layer: "human", text: "旧近况二", state: "frozen", validTo: "2026-11-13T16:44:00.662Z" }),
    ];
    const notices = layerSuppressionNotices(items, ["human"]);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain("layer_suppressed:human");
    expect(notices[0]).toContain("rows=3");
    expect(notices[0]).toContain("frozen=2");
    expect(notices[0]).toContain("validTo=3");
  });

  it("声明层纯冻结（无 supersededBy）整层照常进卡 → 不再告警：values/boundary/narrative 三层同口径", () => {
    // 2026-11-20 实测定论：这三层带 validTo 的行 supersededBy 命中 0 条，validTo 全是漂移冻结顺手写的，
    // 不是「被结论合并取代」。若继续按 validTo 拦，values 18 行整层消失、narrative 4 行消失，
    // 八层人格在卡面只剩六层（A1 攻击2 的直接复现路径）。
    const items = [
      item({ layer: "values", text: "宁可作废也不糊弄", state: "frozen", validTo: "2026-11-18T02:52:57.145Z" }),
      item({ layer: "boundary", text: "不碰没被点名的原文件", state: "frozen", validTo: "2026-11-17T11:02:45.319Z" }),
      item({ layer: "narrative", text: "从追根因走到先止损", state: "frozen", validTo: "2026-11-18T18:26:21.439Z" }),
    ];
    expect(cardLinesFromItems(items, ["values"])).toEqual(["宁可作废也不糊弄"]);
    expect(cardLinesFromItems(items, ["boundary"])).toEqual(["不碰没被点名的原文件"]);
    expect(cardLinesFromItems(items, ["narrative"])).toEqual(["从追根因走到先止损"]);
    expect(layerSuppressionNotices(items, ["values", "boundary", "narrative"])).toEqual([]);
  });

  it("声明层被结论合并取代（有 supersededBy）仍然出局：不能因为放宽就复活替补已被接管的旧行", () => {
    const items = [
      item({ layer: "values", text: "旧价值（已被合并）", state: "frozen", validTo: "2026-11-18T02:52:57.145Z", supersededBy: "values:new" }),
      item({ layer: "values", text: "现行价值" }),
    ];
    expect(cardLinesFromItems(items, ["values"])).toEqual(["现行价值"]);
  });

  it("「挣来的」层被冻仍然出局：identity 纯冻结 + validTo 不进卡（放宽只给声明层）", () => {
    const items = [item({ layer: "identity", text: "被冻的性格句", state: "frozen", validTo: "2026-11-18T02:52:57.145Z" })];
    expect(cardLinesFromItems(items, ["identity"])).toEqual([]);
    expect(layerSuppressionNotices(items, ["identity"])[0]).toContain("layer_suppressed:identity");
  });

  it("有行且真进了卡 → 不告警；层里一行都没有 → 也不告警（不制造噪音）", () => {
    expect(layerSuppressionNotices([item({ layer: "identity", text: "我先跑一遍再报" })], ["identity", "values"])).toEqual([]);
    expect(layerSuppressionNotices([], ["values"])).toEqual([]);
  });
});

describe("最近的变化：章节与人格层 narrative 的预算仲裁（2026-11-20）", () => {
  const first = { text: "章节：从追根因走到先止损" };
  const second = { text: "章节：把收尾都落进仓库" };
  const persona = { text: "人格层：宁可慢交付也不含糊" };

  const wide = { blockMaxChars: 230, chapterMaxChars: 140 };

  it("章节只 1 条时不动顺序：人格层本来就排第 2 位", () => {
    expect(withNarrativeReserve([first, persona], 1, wide)).toEqual([first, persona]);
  });

  it("章节满 2 条时让人格层保底 1 行：第 2 条章节换成人格层首行", () => {
    // 生产实测：narrativeInjectionLines 最多 2 条、recentBlock 只取前 2 行，两头上限撞在一起 →
    // persona narrative 5 行 0 行进卡。这里锁死「章节不能把人格层整层挤掉」。
    expect(withNarrativeReserve([first, second, persona], 2, wide)).toEqual([first, persona]);
  });

  it("没有可保底的人格层行时不造行：原样返回前两条章节", () => {
    expect(withNarrativeReserve([first, second], 2, wide)).toEqual([first, second]);
  });

  it("章节行超预算就先压短最新章，而不是让块把自己保进来的那行截掉", () => {
    // 生产原形：章节行上限 140 字、块上限 230 字、人格行 60 字 → 140+1+60=201 放得下；
    // 一旦人格行到 100 字以上就是 241 > 230，capBlockLines 会从尾部删行，正好删掉刚保进来的人格行。
    const longChapter = { text: "章".repeat(140) };
    const longPersona = { text: "人".repeat(100) };
    const out = withNarrativeReserve([longChapter, { text: "另一章" }, longPersona], 2, wide);
    expect(out).toHaveLength(2);
    expect(out[1]).toEqual(longPersona);
    expect(out[0]?.text.endsWith("…")).toBe(true);
    expect((out[0]?.text ?? "").length + 1 + 100).toBeLessThanOrEqual(230);
  });

  it("预算连一行章节都放不下时只留人格行：不为凑数留半个省略号", () => {
    const out = withNarrativeReserve([first, second, { text: "人".repeat(225) }], 2, wide);
    expect(out).toEqual([{ text: "人".repeat(225) }]);
  });

  it("不改原数组，也不丢 evidenceIds", () => {
    const input = [{ text: "a", evidenceIds: ["e1"] }, { text: "b" }, { text: "c", evidenceIds: ["e2"] }];
    const out = withNarrativeReserve(input, 2, wide);
    expect(out).toEqual([{ text: "a", evidenceIds: ["e1"] }, { text: "c", evidenceIds: ["e2"] }]);
    expect(input).toHaveLength(3);
  });
});

/**
 * H 面载体三项从声明层一路到卡面，中间要过 readAgentProfile → buildCardInput →
 * v13Input 三道组装，每一道都是手写解构（少写一个字段就静默丢一栏，typecheck 也不会红）。
 *
 * 生产上这三栏一次都没出现过：agt-2m7buribzz 在 metadata 库里没有设定行。
 * 所以这里锁的是「只要声明层给了，就一定走到卡面」——把数据缺失与代码缺失分开，
 * 免得下次再看到 H 面 0 分时又要从头证一遍到底是哪一头。
 */
describe("H：载体三栏从声明层贯通到卡面（组装链不断字段）", () => {
  it("形象/常驻场景/随身物在整卡正文里逐字出现", async () => {
    const { store } = makeStore({});
    const card = await assembleSoulCard({
      store,
      tenant: TENANT,
      now: NOW,
      readAgentProfile: async () => ({
        name: "砚舟",
        appearance: "三十来岁，戴一副旧黑框眼镜。",
        habitat: "靠窗那张桌子前干活",
        belongings: "一本卷了边的便签本",
        traits: [{ label: "严谨", weight: 0.6 }],
      }),
    });
    expect(card.text).toContain("砚舟");
    // 形象进第一眼（在卡面），常驻场景与随身物进生活块（只在 blocks 里）。
    expect(card.text).toContain("三十来岁，戴一副旧黑框眼镜。");
    expect(blockOf(card, "life")).toContain("我常在靠窗那张桌子前干活");
    expect(blockOf(card, "life")).toContain("身上常带着一本卷了边的便签本");
  });

  it("声明层只给名字时三栏一个字都不编，且生活块不空造模板句", async () => {
    const { store } = makeStore({});
    const card = await assembleSoulCard({
      store,
      tenant: TENANT,
      now: NOW,
      readAgentProfile: async () => ({ name: "砚舟", traits: [{ label: "严谨", weight: 0.6 }] }),
    });
    expect(card.text).toContain("砚舟");
    expect(blockOf(card, "life")).not.toContain("我常在");
    expect(blockOf(card, "life")).not.toContain("身上常带着");
  });

  it("载体三栏进的是第一眼与生活两块，不是塞进性格块当人格锚", async () => {
    const { store } = makeStore({});
    const card = await assembleSoulCard({
      store,
      tenant: TENANT,
      now: NOW,
      readAgentProfile: async () => ({
        name: "砚舟",
        appearance: "戴一副旧黑框眼镜",
        habitat: "靠窗那张桌子前干活",
        belongings: "一本卷了边的便签本",
      }),
    });
    const first = card.blocks.find((b) => b.id === "firstLook");
    const life = card.blocks.find((b) => b.id === "life");
    expect(first?.chars ?? 0).toBeGreaterThan(0);
    expect(life?.chars ?? 0).toBeGreaterThan(0);
    // 载体三栏不该出现在「性格」块：那里的每一行都是行为锚或反应规则。
    // 直接读性格块的正文——旧写法在卡文本里找「\n性格\n」小标题，锚卡没有小标题，
    // 切片恒为空串，那两条 not.toContain 就成了永远为真的假断言。
    const character = blockOf(card, "character");
    expect(character).not.toContain("戴一副旧黑框眼镜");
    expect(character).not.toContain("靠窗那张桌子前干活");
  });
});


