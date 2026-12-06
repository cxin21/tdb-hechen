import { describe, expect, it, vi } from "vitest";
import type { ServerResponse } from "node:http";
import { handleSoulCardRoute } from "../soul-card-endpoint.js";
import type { PersonaItem } from "../../core/soul/types.js";

/**
 * P2-B：端点解析 `?participants=` / `?session=`。
 *
 * 三条硬口径（spec §4 P2-B）：
 *   1) 不传 participants：响应 text 与改前基线逐字节相同，且**不出现** `data.persons`
 *      字段（未过滤不是空数组）；
 *   2) `participants=p_a,p_b`：`data.persons` 回显解析后的 person_key，且 human 段按人过滤；
 *   3) `participants=`（空串）：当 `[]` 处理——不留任何人的档案行，`data.persons` 回显 `[]`。
 *      2026-11-18 收敛：无主行（key===""）不再当全局共性行兜底，跨人共性未实现。
 * 另加一条：展示名形态（唯一命中才用，0 条/≥2 条丢弃），这是 spec 里 ② 的核心。
 */

const res = {} as ServerResponse;

/** v13 金样：同一组 fixture（human 行带字段前缀）跑出来的整卡正文。改动渲染器就重冻结这一行——它是「默认输出变了」的硬证据。 */
// P5（ADR-0030 D2）重冻结：卡面从「九块散文 + 小标题」降成三段锚——她是谁 / 关系 / 安全红线。
// P5 第二轮再重冻结：卡面收成两段（她是谁 / 关系）——读法与红线都移出卡面，
// 红线进 GET /v3/soul/card 的 redline 段，读法彻底不进注入面；hash 只看正文。
const GOLDEN_TEXT =
  "小满。\n\n相处上，你偏好先灰度再全量；相处上，你讨厌被替着做决定；我们说好：你管发布窗口；你要求我：你要求结论带证据；你是先把结论说清楚；R1：你上次说别替你猜\n\n<!-- persona-card v=\"13\" hash=\"c4eb0f1aa97c\" -->";
const PERSON_A = "p_a";
const PERSON_B = "p_b";
const TENANT_QS = "team=t-sim&user=u-sim&agent=a-sim";

function item(partial: Partial<PersonaItem> & { layer: PersonaItem["layer"]; text: string }): PersonaItem {
  return {
    itemId: `i-${partial.layer}-${partial.text.slice(0, 8)}`,
    state: "active",
    weight: 0.7,
    evidenceIds: ["e1"],
    evidenceDays: ["2026-11-08"],
    evidenceOrigins: ["user"],
    createdAt: "2026-11-08T00:00:00.000Z",
    updatedAt: "2026-11-08T00:00:00.000Z",
    lastEvidenceAt: "2026-11-08T00:00:00.000Z",
    ...partial,
  };
}

function items(): PersonaItem[] {
  return [
    item({ layer: "human", text: "相处：他偏好先灰度再全量", lastEvidenceAt: "2026-11-08T10:00:00.000Z", meta: { person: { key: PERSON_A } } }),
    item({ layer: "human", text: "相处：他讨厌被替着做决定", lastEvidenceAt: "2026-11-08T09:00:00.000Z", meta: { person: { key: PERSON_A } } }),
    item({ layer: "human", text: "约定：他管发布窗口", lastEvidenceAt: "2026-11-08T08:00:00.000Z", meta: { person: { key: PERSON_B } } }),
    item({ layer: "human", text: "要求：他要求结论带证据", lastEvidenceAt: "2026-11-08T07:00:00.000Z", meta: { person: { key: PERSON_B } } }),
    item({ layer: "human", text: "身份：先把结论说清楚", lastEvidenceAt: "2026-11-08T06:00:00.000Z", meta: { person: { key: "" } } }),
    item({ layer: "relationship", text: "R1：他上次说别替他猜", lastEvidenceAt: "2026-11-08T05:00:00.000Z" }),
  ];
}

/** `persons` 行：名字 → person_key 解析的数据源（listSoulPersons）。 */
/** 租户内默认的人物目录：key 校验（P2-B2）与展示名解析都以它为准。 */
const DEFAULT_PERSONS = [
  { personKey: PERSON_A, displayName: "何晨", aliases: ["小何"] },
  { personKey: PERSON_B, displayName: "林工", aliases: [] },
];

function makeStore(
  persons: Array<{ personKey: string; displayName: string; aliases?: string[] }> = DEFAULT_PERSONS,
  episodes: Array<{ sessionId: string; persons?: string[] }> = [],
) {
  return {
    readLastSoulSnapshot: async () => null,
    listSoulPersona: async () => items(),
    readSoulTraitState: async () => null,
    listSoulTraitLabels: async () => [],
    writeSoulSnapshot: vi.fn(),
    listSoulPersons: async () => persons,
    listSoulEpisodes: async () => episodes as never,
  };
}

async function callCard(query: string, store: ReturnType<typeof makeStore>) {
  const sendJson = vi.fn();
  const handled = await handleSoulCardRoute(new URL(`/v3/soul/card?${TENANT_QS}${query}`, "http://localhost"), "GET", sendJson, res, {
    getStore: () => store as never,
    getReadAgentProfile: () => (async () => ({ name: "小满" }) as never),
  });
  expect(handled).toBe(true);
  const [, status, payload] = sendJson.mock.calls[0]!;
  expect(status).toBe(200);
  return (payload as { data: Record<string, unknown> }).data;
}

/**
 * 取「我们」块的行。P5 起卡面不再印九块小标题，但端点仍随卡返回 blocks 元数据，
 * 每块带自己的 text（与是否上卡无关）——按 id 取，比按小标题切卡面稳。
 */
function usBlock(data: Record<string, unknown>): string[] | null {
  const blocks = data.blocks as Array<{ id: string; text?: string; source?: string }> | undefined;
  const us = blocks?.find((b) => b.id === "us");
  if (us === undefined || us.source === "absent") return null;
  return (us.text ?? "").split("\n").filter((l) => l !== "");
}

describe("P2-B GET /v3/soul/card?participants=…", () => {
  it("不传 participants：text 与改前金样逐字节相同，且不出现 data.persons", async () => {
    const data = await callCard("", makeStore());
    expect(data.text).toBe(GOLDEN_TEXT);
    expect("persons" in data).toBe(false);
    expect(usBlock(data)).toHaveLength(6);
  });

  it("participants=p_a：回显 persons，且 human 段只留 A（无主行不兜底）", async () => {
    const data = await callCard("&participants=p_a", makeStore());
    expect(data.persons).toEqual([PERSON_A]);
    expect(usBlock(data)).toEqual(["相处上，你偏好先灰度再全量", "相处上，你讨厌被替着做决定"]);
    expect(String(data.text)).not.toContain("我们说好：你管发布窗口");
  });

  it("participants=（空串）：当 [] 处理，不留任何人的档案行，回显空数组", async () => {
    const data = await callCard("&participants=", makeStore());
    expect(data.persons).toEqual([]);
    expect(usBlock(data) ?? []).toEqual([]);
    // 空名单仍是有语义的过滤：A 的行与无主行都消失。
    expect(String(data.text)).not.toContain("相处上，他偏好先灰度再全量");
    expect(String(data.text)).not.toContain("你是先把结论说清楚");
  });

  it("P2-B2：p_ 前缀的 key 不在本租户时丢弃，不谎报「按这个人过滤了」", async () => {
    const data = await callCard("&participants=p_does_not_exist", makeStore());
    // 显式名单全部无效 → 解析结果 []，回显 []（不是 undefined），human 段为空；
    // 关键是不能把不存在的 key 原样回显，否则面板会以为「按这个人过滤了」。
    expect(data.persons).toEqual([]);
    expect(usBlock(data) ?? []).toEqual([]);
    expect(String(data.text)).not.toContain("你是先把结论说清楚");
  });

  it("展示名形态：唯一命中才用；0 条与 ≥2 条都丢弃（不猜）", async () => {
    const unique = makeStore([{ personKey: PERSON_A, displayName: "何晨", aliases: ["小何"] }]);
    expect((await callCard("&participants=何晨", unique)).persons).toEqual([PERSON_A]);
    expect((await callCard("&participants=小何", unique)).persons).toEqual([PERSON_A]);

    const none = makeStore([{ personKey: PERSON_A, displayName: "何晨" }]);
    expect((await callCard("&participants=张三", none)).persons).toEqual([]);

    const ambiguous = makeStore([
      { personKey: PERSON_A, displayName: "何晨" },
      { personKey: PERSON_B, displayName: "何晨" },
    ]);
    expect((await callCard("&participants=何晨", ambiguous)).persons).toEqual([]);
  });

  it("只给 session 且该会话有 persons_json：回显该组 key，并按其过滤 human 段", async () => {
    // 会话里的 persons_json 也是 person_key，同样要过租户存在性校验（P2-B2）
    const store = makeStore(DEFAULT_PERSONS, [
      { sessionId: "s-other", persons: [PERSON_B] },
      { sessionId: "s1", persons: [PERSON_A] },
    ]);
    const data = await callCard("&session=s1", store);
    expect(data.persons).toEqual([PERSON_A]);
    expect(usBlock(data)).toEqual(["相处上，你偏好先灰度再全量", "相处上，你讨厌被替着做决定"]);
  });

  it("session 指向无 episode / persons_json 为空的会话：按「未知」处理，不过滤且不回显", async () => {
    const store = makeStore([], [
      { sessionId: "s-other", persons: [PERSON_B] },
      { sessionId: "s-empty", persons: [] },
    ]);
    const unknown = await callCard("&session=nope", store);
    expect("persons" in unknown).toBe(false);
    expect(unknown.text).toBe(GOLDEN_TEXT);

    const empty = await callCard("&session=s-empty", store);
    expect("persons" in empty).toBe(false);
    expect(empty.text).toBe(GOLDEN_TEXT);
  });
});
