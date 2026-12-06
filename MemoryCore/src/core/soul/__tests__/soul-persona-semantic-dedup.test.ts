/**
 * L6.9（2026-11-24）语义同义去重的可查判据。纯函数，零 IO、零生产库。
 *
 * 1) 没有向量器 → 整段跳过（skipped=no_embed），items 原样返回，一行都不动；
 * 2) 同义三行 → 1 簇、2 行写 validTo + supersededBy，代表取 weight 最高的；
 * 3) 代表护栏：并查集会把 A~B~C 串成一片，但 C 与代表 A 的 cos 低于护栏 → 拆出去另立一簇；
 * 4) 幂等：把结果再喂一遍，不产生新的取代（「下一轮不会继续合并」的执行证明）；
 * 5) 只治默认层（identity）：别的层不动；
 * 6) 取向量失败 → skipped=embed_failed，不写半份结论。
 */
import { describe, expect, it } from "vitest";
import type { PersonaItem } from "../types.js";
import { planSemanticDuplicates } from "../persona.js";
import { runSoulMaintenance } from "../worker.js";

const NOW = "2026-11-24T08:00:00.000Z";
const NEXT = "2026-11-24T09:00:00.000Z";
const CREATED = "2026-11-23T00:00:00.000Z";

function item(layer: PersonaItem["layer"], id: string, text: string, weight: number): PersonaItem {
  return {
    itemId: `${layer}:${id}`,
    layer,
    text,
    state: "active",
    weight,
    evidenceIds: [`ep-${id}`],
    evidenceDays: ["2026-11-23"],
    evidenceOrigins: ["episode"],
    createdAt: CREATED,
    updatedAt: CREATED,
    lastEvidenceAt: CREATED,
  };
}

/** 单位向量：角度用度，cos 就等于差角的余弦，好读也好算。 */
function vec(deg: number): number[] {
  const rad = (deg * Math.PI) / 180;
  return [Math.cos(rad), Math.sin(rad)];
}

function embedOf(table: Record<string, number[]>) {
  return async (text: string): Promise<number[]> => {
    const hit = table[text];
    if (hit === undefined) throw new Error("no vector for " + text);
    return hit;
  };
}

describe("planSemanticDuplicates：语义同义去重（L6.9）", () => {
  it("没有向量器 → 整段跳过，一行不动", async () => {
    const items = [item("identity", "a", "陪坐不追问", 0.6), item("identity", "b", "安静陪着不追问", 0.6)];
    const plan = await planSemanticDuplicates(items, { now: NOW });
    expect(plan.skipped).toBe("no_embed");
    expect(plan.superseded).toEqual([]);
    expect(plan.items).toEqual(items);
  });

  it("同义三行 → 1 簇，保留 weight 最高的，其余写 validTo", async () => {
    const a = "我把不追问当作陪伴的前提。";
    const b = "不追问，是我陪他的前提。";
    const c = "陪伴的前提是不追问。";
    const items = [item("identity", "a", a, 0.6), item("identity", "b", b, 0.9), item("identity", "c", c, 0.6)];
    const plan = await planSemanticDuplicates(items, {
      now: NOW,
      embed: embedOf({ [a]: vec(0), [b]: vec(5), [c]: vec(8) }),
    });
    expect(plan.clusters).toBe(1);
    expect(plan.skipped).toBeUndefined();
    const byId = (id: string) => plan.items.find((i) => i.itemId === `identity:${id}`)!;
    expect(byId("b").validTo).toBeUndefined();
    expect(byId("a").validTo).toBe(NOW);
    expect(byId("a").supersededBy).toBe("identity:b");
    expect(byId("a").supersededReason).toBe("semantic:duplicate");
    expect(byId("c").supersededBy).toBe("identity:b");
    expect(plan.superseded.map((s) => s.itemId).sort()).toEqual(["identity:a", "identity:c"]);
  });

  it("代表护栏：并查集串成一片后，离代表太远的句子拆出去另立一簇", async () => {
    // A=0°、B=35°、C=70°：A~B 与 B~C 都 ≥0.80（并查集会连成一片），但 C 与代表 A 只有 0.342 < 0.66。
    const a = "陪坐不追问。";
    const b = "安静陪着，不追问。";
    const c = "开会时在外头等着，散会再听他说。";
    const items = [item("identity", "a", a, 0.9), item("identity", "b", b, 0.6), item("identity", "c", c, 0.6)];
    const plan = await planSemanticDuplicates(items, {
      now: NOW,
      embed: embedOf({ [a]: vec(0), [b]: vec(35), [c]: vec(70) }),
    });
    expect(plan.clusters).toBe(2);
    expect(plan.superseded.map((s) => s.itemId)).toEqual(["identity:b"]);
    const kept = plan.items.find((i) => i.itemId === "identity:c")!;
    expect(kept.validTo).toBeUndefined();
  });

  it("幂等：拿结果再跑一遍，不产生新的取代", async () => {
    const a = "陪坐不追问。";
    const b = "安静陪着，不追问。";
    const c = "不追问地陪着。";
    const items = [item("identity", "a", a, 0.9), item("identity", "b", b, 0.6), item("identity", "c", c, 0.6)];
    const embed = embedOf({ [a]: vec(0), [b]: vec(10), [c]: vec(12) });
    const first = await planSemanticDuplicates(items, { now: NOW, embed });
    expect(first.superseded).toHaveLength(2);
    expect(first.clusters).toBe(1);
    const second = await planSemanticDuplicates(first.items, { now: NEXT, embed });
    expect(second.superseded).toEqual([]);
    expect(second.clusters).toBe(1);
  });

  it("只治 identity：别的层即使同义也不动", async () => {
    const a = "先取证再改代码。";
    const b = "改代码之前先取证。";
    const items = [item("relationship", "a", a, 0.6), item("relationship", "b", b, 0.6)];
    const plan = await planSemanticDuplicates(items, { now: NOW, embed: embedOf({ [a]: vec(0), [b]: vec(3) }) });
    expect(plan.skipped).toBe("no_layer");
    expect(plan.superseded).toEqual([]);
  });

  it("取向量失败 → 整段跳过，不写半份结论", async () => {
    const a = "陪坐不追问。";
    const items = [item("identity", "a", a, 0.6), item("identity", "b", "安静陪着。", 0.6)];
    const plan = await planSemanticDuplicates(items, {
      now: NOW,
      embed: async () => { throw new Error("embedding down"); },
    });
    expect(plan.skipped).toBe("embed_failed");
    expect(plan.superseded).toEqual([]);
    expect(plan.items).toEqual(items);
  });
});

// ───────────────────────────── worker 接线（5a-4）
function fakeStore(rows: PersonaItem[]) {
  const committed: { upsert: PersonaItem[]; ledger: Array<{ action: string; gates: string[]; itemId?: string }> }[] = [];
  const store = {
    listSoulPersona: () => rows,
    commitSoulPersona: (_t: unknown, p: { upsert: PersonaItem[]; ledger: Array<{ action: string; gates: string[]; itemId?: string }> }) => {
      committed.push(p);
      return { upserted: p.upsert.length, ledgered: p.ledger.length };
    },
    readSoulState: () => null,
    writeSoulState: () => undefined,
    recentAffectSignals: () => [],
    readCoreValue: () => [],
  };
  return { store, committed };
}

describe("worker 5a-4：语义同义去重接进管线", () => {
  it("identity 三条同义 → 提交时两条带 validTo，账本记 semantic_duplicate，报告给簇数", async () => {
    const a = "我把不追问当作陪伴的前提。";
    const b = "不追问，是我陪他的前提。";
    const c = "陪伴的前提是不追问。";
    const rows = [item("identity", "a", a, 0.6), item("identity", "b", b, 0.9), item("identity", "c", c, 0.6)];
    const { store, committed } = fakeStore(rows);
    const table: Record<string, number[]> = { [a]: vec(0), [b]: vec(5), [c]: vec(8) };
    const report = await runSoulMaintenance({
      store: store as never,
      tenant: { teamId: "t", userId: "u", agentId: "a" },
      now: NOW,
      config: {},
      trigger: "test",
      embed: embedOf(table),
    });
    expect(report.semanticClusters).toBe(1);
    expect(report.semanticDuplicate).toBeGreaterThanOrEqual(2);
    const payload = committed.at(-1)!;
    const kept = payload.upsert.filter((i) => i.itemId.startsWith("identity:") && i.validTo === undefined);
    expect(kept.map((i) => i.itemId)).toEqual(["identity:b"]);
    const ledger = payload.ledger.filter((l) => (l.gates ?? []).includes("semantic_duplicate"));
    expect(ledger.length).toBeGreaterThanOrEqual(2);
    expect(ledger.every((l) => l.action === "invalidate")).toBe(true);
  });

  it("没有 embed 依赖 → 整段不执行，报告不出 semanticClusters", async () => {
    const rows = [item("identity", "a", "陪坐不追问。", 0.6), item("identity", "b", "安静陪着。", 0.6)];
    const { store, committed } = fakeStore(rows);
    const report = await runSoulMaintenance({
      store: store as never,
      tenant: { teamId: "t", userId: "u", agentId: "a" },
      now: NOW,
      config: {},
      trigger: "test",
    });
    expect(report.semanticClusters).toBeUndefined();
    const payload = committed.at(-1)!;
    expect(payload.upsert.filter((i) => i.validTo !== undefined)).toEqual([]);
  });
});
