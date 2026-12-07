/**
 * ADR-0040：对方模型的可数事实真的进了稳定段。
 *
 * 验收口径（用户 m01467 + lead 裁决 B+）：
 *  - 稳定段的【关于对面】末块出现「数字 + 时刻 + 逐字引文」齐全的行；
 *  - 不出现任何结论词（「他要的是」「我猜」「说明他」…）——命题根本不进注入面；
 *  - 覆盖日不足的人整块不写（不占位、不写「还不了解他」）。
 *
 * 走的是真路径：真临时库 → runPersonStateMaintenance 写 model_json → assembleSoulCard 渲染。
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VectorStore } from "../../store/sqlite.js";
import { assembleSoulCard } from "../card-service.js";
import { runPersonStateMaintenance } from "../person-state.js";
import { parseMetaPerceptionModel } from "../meta-perception.js";
import type { SoulEpisode } from "../types.js";

const TENANT = { teamId: "t1", userId: "u1", agentId: "a1" };
const HE = "p_he";
const LONELY = "p_lonely";
const NOW = "2026-12-07T12:00:00.000Z";
const SECTION_HEAD = "## 【关于对面】";

function tmpDb(): string {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), "soul-meta-perception-")), "vectors.db");
}

function makeStore(dbPath: string): VectorStore {
  const store = new VectorStore(dbPath, 0);
  const initRes = store.init();
  if (store.isDegraded()) throw new Error("临时库初始化降级（环境问题）：" + initRes.reason);
  return store;
}

function ep(over: Partial<SoulEpisode> & { episodeId: string; at: string }): SoulEpisode {
  return {
    day: over.at.slice(0, 10),
    kind: "work",
    title: "t",
    object: "",
    participants: ["何晨", "assistant"],
    userStance: "",
    agentStance: "",
    cost: "",
    outcome: "",
    valence: 0,
    arousal: 0,
    intensity: 0,
    evidenceIds: [],
    sessionId: "s1",
    quote: null,
    affectSource: "none",
    persons: [HE],
    ...over,
  };
}

function userQuote(text: string): SoulEpisode["quote"] {
  return { text, role: "user", recordId: "r-" + text.length };
}

/** 何晨：三整天、4 条可归类提及 + 1 条纠正 → 三组事实齐全。 */
function heEpisodes(): SoulEpisode[] {
  return [
    ep({
      episodeId: "ep-he-1",
      at: "2026-11-20T09:00:00.000Z",
      kind: "correction",
      object: "门禁",
      userStance: "是我搞错，顺序反了",
      quote: userQuote("是我搞错，顺序反了"),
    }),
    ep({ episodeId: "ep-he-2", at: "2026-11-28T09:00:00.000Z", object: "门禁", quote: userQuote("先说结论，再展开") }),
    ep({ episodeId: "ep-he-3", at: "2026-12-05T09:30:00.000Z", object: "门禁", quote: userQuote("这个门禁要拦住") }),
    ep({ episodeId: "ep-he-4", at: "2026-12-05T10:00:00.000Z", object: "排期", quote: userQuote("排期往后挪两天") }),
  ];
}

/** 只有一天的人：覆盖日不足 → 整块空。 */
function lonelyEpisodes(): SoulEpisode[] {
  return [
    ep({
      episodeId: "ep-lo-1",
      at: "2026-12-05T09:00:00.000Z",
      object: "联调",
      persons: [LONELY],
      quote: userQuote("联调先跑通"),
    }),
    ep({
      episodeId: "ep-lo-2",
      at: "2026-12-05T15:00:00.000Z",
      object: "联调",
      persons: [LONELY],
      quote: userQuote("联调再跑一遍"),
    }),
  ];
}

function sectionBody(text: string): string[] {
  const head = text.indexOf(SECTION_HEAD);
  if (head < 0) return [];
  const rest = text.slice(head + SECTION_HEAD.length);
  const next = rest.indexOf("\n## ");
  const body = next < 0 ? rest : rest.slice(0, next);
  return body
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/** 结论词表：这些词一旦出现在对面块里，就说明命题漏进了注入面。 */
const CONCLUSION_WORDS = ["他要的是", "他想要的是", "我猜", "说明他", "意味着他", "所以他重视", "重视效率", "喜欢先给结论"];

describe("ADR-0040 注入面：可数事实进【关于对面】末块", () => {
  it("真库写入 model_json → 卡里出现三行可数事实，且没有结论词", async () => {
    const store = makeStore(tmpDb());
    store.upsertSoulPerson(TENANT, { personKey: HE, displayName: "何晨" });
    const episodes = heEpisodes();
    store.commitSoulEpisodes(TENANT, episodes);

    const first = await runPersonStateMaintenance({ store, tenant: TENANT, episodes, now: NOW });
    expect(first.updated).toBe(1);

    const row = store.listSoulPersonStates(TENANT).find((r) => r.person_key === HE)!;
    const model = parseMetaPerceptionModel(row.model_json)!;
    expect(model).not.toBeNull();
    expect(model.rows.map((r) => r.kind)).toEqual(["expects_role", "investment", "tolerance"]);

    const card = await assembleSoulCard({ store, tenant: TENANT, persons: [HE], now: NOW, persist: false });
    // 注入面是 prompt（稳定段），卡面是 text——对方模型只进前者。
    const injected = card.prompt.text;
    const body = sectionBody(injected);
    expect(body.length).toBeGreaterThan(0);
    const metaLines = body.filter((line) => /次里 \d+ 次为|次纠正里 \d+ 次说|他来了 \d+ 次/.test(line));
    expect(metaLines).toEqual([
      "- 他 4 次里 3 次为「门禁」（最近 12-05 09:30「这个门禁要拦住」）",
      "- 他来了 4 次，最近 12-05 10:00（「排期往后挪两天」）",
      "- 他 1 次纠正里 1 次说「是我搞错」（最近 11-20 09:00「是我搞错，顺序反了」）",
    ]);
    // 末块：这三行之后【关于对面】节里不再有别的内容。
    expect(body[body.length - 1]).toBe(metaLines[metaLines.length - 1]);
    // 每行都带三要素（数字 / 时刻 / 逐字引文），缺一这行就不该存在。
    for (const line of metaLines) {
      expect(line).toMatch(/\d+/);
      expect(line).toMatch(/\d{2}-\d{2} \d{2}:\d{2}/);
      expect(line).toMatch(/「[^」]+」/);
    }
    // 同一批事实只允许一个注入点：注入面里每行只出现一次。
    for (const line of metaLines) {
      expect(injected.split(line.slice(2)).length - 1).toBe(1);
    }
    for (const word of CONCLUSION_WORDS) {
      expect(injected).not.toContain(word);
      expect(card.text).not.toContain(word);
    }
    // 卡面不带对方模型（这一节的读者是提示词里的她，不是卡面读者）。
    expect(card.text).not.toContain("次里 3 次为");
  });

  it("覆盖日不足的人：整块空串，不占位也不写「还不了解他」", async () => {
    const store = makeStore(tmpDb());
    store.upsertSoulPerson(TENANT, { personKey: LONELY, displayName: "周衡" });
    const episodes = lonelyEpisodes();
    store.commitSoulEpisodes(TENANT, episodes);
    await runPersonStateMaintenance({ store, tenant: TENANT, episodes, now: NOW });

    const row = store.listSoulPersonStates(TENANT).find((r) => r.person_key === LONELY)!;
    const model = parseMetaPerceptionModel(row.model_json)!;
    expect(model.rows).toEqual([]);

    const card = await assembleSoulCard({ store, tenant: TENANT, persons: [LONELY], now: NOW, persist: false });
    expect(card.prompt.text).not.toMatch(/次里 \d+ 次为|次纠正里 \d+ 次说|他来了 \d+ 次/);
    expect(card.prompt.text).not.toContain("还不了解");
  });

  it("同 now 重跑一次：model_json 重算而非追加（逐字节相同）", async () => {
    const store = makeStore(tmpDb());
    store.upsertSoulPerson(TENANT, { personKey: HE, displayName: "何晨" });
    const episodes = heEpisodes();
    store.commitSoulEpisodes(TENANT, episodes);
    await runPersonStateMaintenance({ store, tenant: TENANT, episodes, now: NOW });
    const once = store.listSoulPersonStates(TENANT).find((r) => r.person_key === HE)!.model_json;
    await runPersonStateMaintenance({ store, tenant: TENANT, episodes, now: NOW });
    const twice = store.listSoulPersonStates(TENANT).find((r) => r.person_key === HE)!.model_json;
    expect(twice).toBe(once);
    expect(parseMetaPerceptionModel(twice)!.rows.find((r) => r.kind === "expects_role")!.count).toBe(3);
  });
});
