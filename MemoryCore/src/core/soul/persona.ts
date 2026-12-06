/**
 * 人格条目生命周期：准入 → 更新（α 约束）→ 合并 → 降级 → 冻结 → 复活 → 渲染预算。
 *
 * 铁律：
 *  - 只增不减。冻结不删除，合并留指针，任何动作都能回滚（before 快照进账本）。
 *  - 更新不是重写：单次文本差异不超过 α（缺省 0.15）。人格靠连续小步漂移演化，
 *    不靠一次「顿悟」翻修——这同时是防注入与防自我膨胀的结构性约束。
 *  - 预算超限必须显式记账（budget_omit），不许静默砍——静默砍是现有系统最难查的坑。
 */
import {
  allPass,
  cosine,
  diffRatio,
  evaluateCandidate,
  failedCodes,
  stripBullet,
  textHash,
  textSimilarity,
  type GateReport,
} from "./gates.js";
import type {
  EvidenceOrigin,
  PersonaItem,
  PersonaItemState,
  SoulBudgetReport,
  SoulLayer,
  SoulMaintenanceConfig,
} from "./types.js";
import { isInjectedLayer } from "./types.js";

export interface MakeItemInput {
  layer: SoulLayer;
  text: string;
  now: string;
  /**
   * 有效期起点：这条事实**第一次被证据支持**的时刻（通常是引用事件的 at）。
   * 不传则落 now —— 那等于「被创建的时刻」，与 createdAt 重合，valid_from 提供零信息
   * （生产 418 行的 |valid_from − created_at| ≤1 秒，正是这个退化形态）。
   * 落库走 COALESCE 不推后（store 里 valid_from = COALESCE(旧, 新)），故只写更早的真起点。
   */
  validFrom?: string;
  weight?: number;
  evidenceIds?: string[];
  evidenceDays?: string[];
  evidenceOrigins?: EvidenceOrigin[];
  meta?: Record<string, unknown>;
  aliases?: string[];
}

export function makePersonaItem(input: MakeItemInput): PersonaItem {
  const text = stripBullet(input.text).trim();
  return {
    itemId: `${input.layer}:${textHash(text)}`,
    layer: input.layer,
    text,
    state: "active",
    weight: clamp01(input.weight ?? 0.6),
    evidenceIds: input.evidenceIds ?? [],
    evidenceDays: input.evidenceDays ?? [],
    evidenceOrigins: input.evidenceOrigins ?? ["soul"],
    createdAt: input.now,
    updatedAt: input.now,
    lastEvidenceAt: input.now,
    // 只有真的知道更早的证据时刻才写：缺省不写这个键，交给 store 读回时按 createdAt 回填
    // （存量迁移口径不变），也不往库里塞一个和 createdAt 同值的假起点。
    ...(typeof input.validFrom === "string" && input.validFrom !== "" ? { validFrom: input.validFrom } : {}),
    aliases: input.aliases,
    meta: input.meta,
  };
}

export interface AdmitResult {
  item: PersonaItem | null;
  reports: GateReport[];
  rejected: boolean;
}

/** 准入：全量闸门通过才造条目；否则只返回判定（调用方记 method 池/账本）。 */
export function planAdmit(input: MakeItemInput & {
  existing: PersonaItem[];
  config: SoulMaintenanceConfig;
  userCorpus?: string[];
  legacy?: boolean;
  /** 本条候选挂在哪几个真实事件上（identity/values/narrative 的正向证据）。 */
  evidenceEpisodeIds?: string[];
  /** voice 引用的逐字原话（准入时校验可回溯；通过后写进 meta.fewShot 供渲染）。 */
  voiceFewShots?: { quote: string; recordId: string }[];
  /** 被引用 episode 的原文（单事件准入要在里面找到具体指称，见 gates.hasConcreteReferent）。 */
  evidenceTexts?: string[];
}): AdmitResult {
  const text = stripBullet(input.text).trim();
  const used = layerUsedChars(input.layer, input.existing);
  const reports = evaluateCandidate(text, {
    layer: input.layer,
    now: input.now,
    existing: input.existing,
    config: input.config,
    layerUsedChars: used,
    userCorpus: input.userCorpus,
    evidenceOrigins: input.evidenceOrigins,
    evidenceEpisodeIds: input.evidenceEpisodeIds,
    evidenceTexts: input.evidenceTexts,
    voiceFewShots: input.voiceFewShots,
    legacy: input.legacy,
    personName: input.config.personName,
    checkDuplicate: true,
  });
  if (!allPass(reports)) return { item: null, reports, rejected: true };
  // few-shot 与 episode 出处一起进 meta：persona 表已有 meta JSON 列，注入与审计都从这里读，
  // 不需要为渲染再加列（加列要迁移，且 json 解析已有稳定路径）。
  const meta: Record<string, unknown> = { ...(input.meta ?? {}) };
  if (input.evidenceEpisodeIds && input.evidenceEpisodeIds.length > 0) {
    meta.episodeIds = Array.from(new Set(input.evidenceEpisodeIds));
  }
  if (input.voiceFewShots && input.voiceFewShots.length > 0) {
    meta.fewShot = input.voiceFewShots.slice(0, input.config.voiceFewShotPerItem);
  }
  return { item: makePersonaItem({ ...input, text, meta }), reports, rejected: false };
}

export interface UpdateResult {
  ok: boolean;
  item: PersonaItem;
  before: PersonaItem;
  reason: string;
  diff: number;
}

/** 更新：只允许 α 以内的小步改写；超限即拒（并记账）。 */
export function planUpdate(
  item: PersonaItem,
  newText: string,
  now: string,
  cfg: SoulMaintenanceConfig,
): UpdateResult {
  const text = stripBullet(newText).trim();
  const diff = diffRatio(item.text, text);
  const before: PersonaItem = { ...item };
  if (diff > cfg.alpha) {
    return {
      ok: false,
      item,
      before,
      diff,
      reason: `单次改写 diff=${diff.toFixed(3)} > α=${cfg.alpha}（拒绝整块翻修）`,
    };
  }
  return {
    ok: true,
    before,
    diff,
    reason: `α 内更新 diff=${diff.toFixed(3)}`,
    item: { ...item, text, updatedAt: now, aliases: item.aliases },
  };
}

export interface MergePlan {
  survivors: PersonaItem[];
  merged: Array<{ item: PersonaItem; into: string; similarity: number }>;
}

/**
 * 合并：同层内相似度 ≥ threshold 的条目并簇，保留权重最高（同权保留更早）的一条，
 * 其余置 merged 并留 mergedInto + 别名；不删除文本，可拆回。
 */
export function planMerge(
  items: PersonaItem[],
  threshold: number,
  now: string,
  similarity: (a: string, b: string) => number = textSimilarity,
): MergePlan {
  const byLayer = new Map<SoulLayer, PersonaItem[]>();
  for (const it of items) {
    // merged 已经是「并入别人的那条」：再当候选会让它每轮被重新合并一次（同一 itemId 反复重写
    // updatedAt、账本每 tick 追加 merge 行）。合并只对仍在场上的条目做。
    if (it.state === "frozen" || it.state === "merged") continue;
    // 已被取代的行不再参与合并：它可能正被读侧按 validTo 过滤，不能把 mergedInto 写到历史行上。
    if (typeof it.validTo === "string" && it.validTo !== "") continue;
    const list = byLayer.get(it.layer) ?? [];
    list.push(it);
    byLayer.set(it.layer, list);
  }
  const survivors: PersonaItem[] = [];
  const merged: MergePlan["merged"] = [];
  for (const [, list] of byLayer) {
    const ordered = [...list].sort(
      (a, b) => b.weight - a.weight || Date.parse(a.createdAt) - Date.parse(b.createdAt),
    );
    const kept: PersonaItem[] = [];
    for (const it of ordered) {
      const host = kept.find((k) => similarity(k.text, it.text) >= threshold);
      if (!host) {
        kept.push(it);
        continue;
      }
      merged.push({ item: { ...it, state: "merged", mergedInto: host.itemId, updatedAt: now }, into: host.itemId, similarity: similarity(host.text, it.text) });
      host.aliases = Array.from(new Set([...(host.aliases ?? []), it.text]));
      host.updatedAt = now;
    }
    survivors.push(...kept);
  }
  return { survivors, merged };
}

export interface ConsolidateResult {
  /** 全量条目（原顺序不变）：被取代的行仍是原对象，只多了 validTo/supersededBy。 */
  items: PersonaItem[];
  /** 本轮新被取代的行：itemId、保留者 itemId、判定码。 */
  superseded: Array<{ itemId: string; by: string; reason: string }>;
}

/**
 * 结论合并（P1-1）：同 (layer, meta.object) 的活跃结论上限 maxPerObject，超出者标失效。
 *
 * 与 planMerge 的分工（两者不能并成一步）：
 *  - planMerge 治「同一句话换了措辞」：按文本相似度聚类，state→merged、留 mergedInto，可拆回；
 *  - 这里治「同一对象堆了太多不同结论」：按结构分桶，state 不变、只写 validTo——
 *    每句原话都必须留在库里可回放（被取代 ≠ 被吞并）。
 *
 * 判定口径：
 *  - 只对 state=active/degraded 且 validTo 为空的行分组：已失效行不再当候选，所以同一批数据
 *    重跑一次不会产生新的取代与账本行（幂等）。
 *  - object 为空整组跳过：voice 这类正常多行层没有对象锚，按层合并会把该说的说话方式砍掉。
 *  - 保留序 weight desc → lastEvidenceAt desc → itemId asc：确定性，且与渲染序同向。
 */
export function consolidatePersona(
  items: PersonaItem[],
  opts: { now: string; maxPerObject?: number },
): ConsolidateResult {
  const now = opts.now;
  const maxPerObject = Math.max(1, Math.floor(opts.maxPerObject ?? 3));
  const groups = new Map<string, PersonaItem[]>();
  for (const it of items) {
    if (it.state !== "active" && it.state !== "degraded") continue;
    if (hasValidTo(it)) continue;
    const object = String((it.meta ?? {}).object ?? "").trim();
    if (object === "") continue;
    const key = it.layer + "\u0000" + object;
    const list = groups.get(key) ?? [];
    list.push(it);
    groups.set(key, list);
  }
  const superseded: ConsolidateResult["superseded"] = [];
  const replaced = new Map<string, PersonaItem>();
  for (const [, list] of groups) {
    if (list.length <= maxPerObject) continue;
    const ordered = [...list].sort(
      (a, b) =>
        b.weight - a.weight
        || Date.parse(b.lastEvidenceAt) - Date.parse(a.lastEvidenceAt)
        || a.itemId.localeCompare(b.itemId),
    );
    const keep = ordered[0]!;
    for (const it of ordered.slice(maxPerObject)) {
      replaced.set(it.itemId, {
        ...it,
        validTo: now,
        supersededBy: keep.itemId,
        supersededReason: "consolidate:cap",
        updatedAt: now,
      });
      superseded.push({ itemId: it.itemId, by: keep.itemId, reason: "consolidate:cap" });
    }
  }
  if (replaced.size === 0) return { items, superseded };
  return { items: items.map((it) => replaced.get(it.itemId) ?? it), superseded };
}

export interface EvidenceDedupPlan {
  items: PersonaItem[];
  superseded: Array<{ itemId: string; by: string; reason: string; similarity: number }>;
}

/** 两串的最长公共子序列占较短串的比例。纯字符判据，不做语义推断。 */
function lcsRatio(a: string, b: string): number {
  const ca = a.replace(/[\s\p{P}\p{S}]+/gu, "");
  const cb = b.replace(/[\s\p{P}\p{S}]+/gu, "");
  if (ca === "" || cb === "") return 0;
  const shorter = ca.length <= cb.length ? ca : cb;
  const longer = ca.length <= cb.length ? cb : ca;
  const prev = new Array<number>(longer.length + 1).fill(0);
  for (let i = 1; i <= shorter.length; i += 1) {
    let diag = 0;
    for (let j = 1; j <= longer.length; j += 1) {
      const keep = prev[j] ?? 0;
      prev[j] = shorter[i - 1] === longer[j - 1] ? diag + 1 : Math.max(keep, prev[j - 1] ?? 0);
      diag = keep;
    }
  }
  return (prev[longer.length] ?? 0) / shorter.length;
}

/**
 * 同证据集同层去重（A3r5 第③条，2026-11-23）：写侧两道治理都够不着的那一类重复。
 *
 * 实测形态（生产三组）：同一批 evidence 长出的两行，措辞只差一个词——
 *   identity:af875132195e6351 / identity:b29bb7994265d5bb 七个 evidence 全同、只差「标成/标为」，LCS 0.898；
 *   self:hx-19a279ce41b6 / self:hx-faab7d70a9ca 同一 ep-98637f76537c7958，Jaccard 0.505 / LCS 0.964。
 * 为什么现有两步都不管：
 *  - planMerge 用 charBigrams Jaccard、阈值 cfg.mergeSimilarity 0.85，而这类对实测只有 0.45–0.55；
 *    把 0.85 降到 0.5 会把 52 条 identity 并成一条（那是灾难）。
 *  - consolidatePersona 只对 meta.object 非空的行分组，而 identity 层整层 object 为空，直接跳过。
 * 真正挡住它们的是读侧 nearDuplicateText（LCS≥0.6），也就是「写的时候重复写、读的时候再折叠」——
 * 库里留下两条语义相同的现行行，任何「按行回答」的读面都会答两遍。
 *
 * 所以这里只加一条窄判据：同层 + 证据集完全相同 + 文本近乎逐字（默认 LCS 比 ≥0.9）。
 * 不动 0.85 全局阈值（降到 0.5 会把整层并成一条），也不碰不同证据集的近义句（那是 planMerge 的活）。
 * 幂等：已写 validTo 的行不再进组，同一批数据重跑不会产生新的取代与账本行。
 * isNew 给了就只取代本轮新写的行（历史行原样留着，不靠修复批量改写过去）。
 */
export function planEvidenceDuplicates(
  items: PersonaItem[],
  opts: { now: string; minRatio?: number; isNew?: (itemId: string) => boolean },
): EvidenceDedupPlan {
  const now = opts.now;
  const minRatio = opts.minRatio ?? 0.9;
  const groups = new Map<string, PersonaItem[]>();
  for (const it of items) {
    if (it.state !== "active" && it.state !== "degraded") continue;
    if (hasValidTo(it)) continue;
    const evidence = Array.from(new Set(it.evidenceIds.filter((e) => String(e) !== ""))).sort();
    // 空证据集不进组：那属于「没证据的行」这一另一类缺陷（由 gate 管），
    // 按空集分桶会把所有无证据行并成一条。
    if (evidence.length === 0) continue;
    const key = it.layer + "\u0000" + evidence.join("\u0001");
    const list = groups.get(key) ?? [];
    list.push(it);
    groups.set(key, list);
  }
  const superseded: EvidenceDedupPlan["superseded"] = [];
  const replaced = new Map<string, PersonaItem>();
  for (const [, list] of groups) {
    if (list.length < 2) continue;
    // 保留序与 consolidatePersona 同向：weight desc → createdAt asc → itemId asc（确定性，不靠传入顺序）。
    const ordered = [...list].sort(
      (a, b) =>
        b.weight - a.weight
        || Date.parse(a.createdAt) - Date.parse(b.createdAt)
        || a.itemId.localeCompare(b.itemId),
    );
    const kept: PersonaItem[] = [];
    for (const it of ordered) {
      const host = kept.find((k) => lcsRatio(k.text, it.text) >= minRatio);
      if (!host) {
        kept.push(it);
        continue;
      }
      // 历史行不动：只有本轮新写的行才被取代（修复不批量改写过去）。
      if (opts.isNew !== undefined && !opts.isNew(it.itemId)) {
        kept.push(it);
        continue;
      }
      const similarity = lcsRatio(host.text, it.text);
      replaced.set(it.itemId, {
        ...it,
        validTo: now,
        supersededBy: host.itemId,
        supersededReason: "evidence:duplicate",
        updatedAt: now,
      });
      superseded.push({ itemId: it.itemId, by: host.itemId, reason: "evidence:duplicate", similarity });
    }
  }
  if (replaced.size === 0) return { items, superseded };
  return { items: items.map((it) => replaced.get(it.itemId) ?? it), superseded };
}

export interface SemanticDedupPlan {
  items: PersonaItem[];
  superseded: Array<{ itemId: string; by: string; reason: string; similarity: number }>;
  /** 收敛后的簇数（= 这一层还剩几个「意思」）。未执行时等于候选行数。 */
  clusters: number;
  /** 未执行的原因：给了就说明 items 原样返回。 */
  skipped?: "no_embed" | "embed_failed" | "no_layer";
}

export interface SemanticDedupOptions {
  now: string;
  /** 语义向量（cosine）。缺席就整段跳过——没有向量器时宁可不判，也不拿词面冒充语义。 */
  embed?: (text: string) => Promise<number[]>;
  /** 边阈值：两行 cos ≥ 它就认为说的是同一件事（缺省见 SOUL_SEMANTIC_DEDUP_EDGE）。 */
  clusterCosine?: number;
  /** 代表护栏：与簇代表 cos < 它的外围句另立一簇（缺省 0.66）。 */
  repFloor?: number;
  /** 治理哪几层（缺省只 identity：其它层本来就不到 12 条）。 */
  layers?: SoulLayer[];
}

/** 迭轮上限：代表之间可能仍相连，再聚一次；identity 实测 2 轮收敛。防呆位，不是调参位。 */
const SEMANTIC_MAX_ROUNDS = 4;

/**
 * 边阈值默认值（P6，2026-11-25：0.80 → 0.70）。
 *
 * 为什么改：0.80 是按「当年攒到 59 条、实际只有 12 个意思」那批行标定的；那批行里有整句换说法
 * 的近义句，cos 能到 0.83 以上。现在池子被前四道写侧治理清过，剩下的语义又更分散，
 * 0.80 在一批 17 条现行行上实测一条都并不到（两两 top cos 最高 0.764）。
 *
 * 实证（生产同一向量器 doubao-embedding-vision / 2048 维，17 条 identity 现行行）：
 *   edge 0.80 / 0.78 → 17 簇；0.76 → 16；0.74 / 0.72 → 14；0.70 → 12；0.68 → 11。
 * 取 0.70：落 12 簇，正好压在 L6.9「identity 现行行 ≤12」的判据线上；再往下 0.68 会开始
 * 并掉「同一天开心与失落」这种确实两件事的行（那对 cos 0.705），属于过度合并。
 *
 * 代表护栏 0.66 不动：它防的是传递闭包把长尾串成一整片，与边阈值是两道不同的闸。
 * 风险：样本只有 17 条，单点标定。灰度时应同时盯簇内是否出现「两件事被并成一件」。
 */
export const SOUL_SEMANTIC_DEDUP_EDGE = 0.7;

/**
 * 语义同义去重（L6.9，2026-11-24）：同一层里「换一整套措辞但说的是同一件事」的现行行。
 *
 * 为什么前面四道写侧治理都不管这件事（生产实测）：
 *  - planMerge 用 charBigram Jaccard、阈值 0.85，而 identity 那 20 多条近义句实测只有 0.45–0.55；
 *    降到 0.5 会把整层并成一条（见上一条 JSDoc 记过的教训）。
 *  - consolidatePersona 只对 meta.object 非空的行分组，identity 层整层 object 为空，直接跳过。
 *  - planEvidenceDuplicates 要求证据集完全相同，而 59 行有 40 个不同的证据集。
 *  - α 改写只治「改几个字」，管不了「整句换说法」。
 * 结果是库里 59 条 identity 现行行实际只有 12 个意思，L6.9 读数 60 条 / 上限 12 条。
 *
 * 判据（2026-11-24 生产实测，agent agt-8lm0s7twho）：
 *  - 并查集：两两 cos ≥ 边阈值连边（当年定的 0.80；P6 起改成 SOUL_SEMANTIC_DEDUP_EDGE = 0.70，
 *    标定过程与实证写在那个常量上）。0.80 当年在 59 条行上恰好 12 簇，簇内语义干净。
 *  - 代表护栏：簇内按 weight desc → createdAt asc → itemId asc 取代表，与代表 cos < 0.66 的外围句
 *    递归拆出去另立簇。没有这道护栏，并查集会顺着「a~b、b~c」把长尾串成一整片（0.80 无护栏是 39 条一簇）。
 *  - 不能用贪心「只跟代表比」：同阈值贪心给 20 簇、并查集给 12 簇——同族里离代表稍远的句子
 *    在贪心下各自立簇，永远收不到 12 条以内。所以这里不能复用 planMerge 的 kept.find 形状。
 *
 * 只写 validTo（不删、不改 state），每行留 invalidate 账本，可原地回滚。
 * 幂等：落到不动点后下一轮再跑不会产生新的取代（代表之间两两 cos 已低于边阈值）。
 */
export async function planSemanticDuplicates(
  items: PersonaItem[],
  opts: SemanticDedupOptions,
): Promise<SemanticDedupPlan> {
  const now = opts.now;
  const layers = new Set<SoulLayer>(opts.layers ?? ["identity"]);
  const edge = opts.clusterCosine ?? SOUL_SEMANTIC_DEDUP_EDGE;
  const floor = Math.min(opts.repFloor ?? 0.66, edge);
  const pool = items.filter(
    (it) =>
      layers.has(it.layer)
      && (it.state === "active" || it.state === "degraded")
      && !hasValidTo(it)
      && it.text.trim() !== "",
  );
  if (pool.length === 0) return { items, superseded: [], clusters: 0, skipped: "no_layer" };

  if (opts.embed === undefined) return { items, superseded: [], clusters: pool.length, skipped: "no_embed" };
  const vecs: number[][] = [];
  try {
    for (const it of pool) vecs.push(Array.from(await opts.embed(it.text)));
  } catch {
    // 取向量失败整段跳过：宁可这一轮不去重，也不拿半份向量算出假的聚簇。
    return { items, superseded: [], clusters: pool.length, skipped: "embed_failed" };
  }
  const cos = (a: number, b: number): number => cosine(vecs[a] ?? [], vecs[b] ?? []);
  const rank = (a: number, b: number): number =>
    (pool[b]?.weight ?? 0) - (pool[a]?.weight ?? 0)
    || Date.parse(pool[a]?.createdAt ?? "") - Date.parse(pool[b]?.createdAt ?? "")
    || String(pool[a]?.itemId ?? "").localeCompare(String(pool[b]?.itemId ?? ""));
  /** 并查集：cos ≥ edge 的全部连成一片（传递闭包——「a~b、b~c 就该同簇」只有这一种做法能表达）。 */
  const unionFind = (idx: number[]): number[][] => {
    const parent = new Map<number, number>();
    for (const i of idx) parent.set(i, i);
    const find = (x: number): number => {
      let root = x;
      while ((parent.get(root) ?? root) !== root) root = parent.get(root) ?? root;
      let cur = x;
      while ((parent.get(cur) ?? cur) !== root) {
        const next = parent.get(cur) ?? root;
        parent.set(cur, root);
        cur = next;
      }
      return root;
    };
    for (let a = 0; a < idx.length; a += 1) {
      for (let b = a + 1; b < idx.length; b += 1) {
        if (cos(idx[a]!, idx[b]!) < edge) continue;
        const ra = find(idx[a]!);
        const rb = find(idx[b]!);
        if (ra !== rb) parent.set(ra, rb);
      }
    }
    const groups = new Map<number, number[]>();
    for (const i of idx) {
      const root = find(i);
      const list = groups.get(root) ?? [];
      list.push(i);
      groups.set(root, list);
    }
    return [...groups.values()];
  };
  /** 代表护栏：跟代表够不着的句子拆出去再聚，防止传递闭包把长尾串成一整片。 */
  const splitByRep = (members: number[]): number[][] => {
    if (members.length <= 1) return [members];
    const rep = [...members].sort(rank)[0]!;
    const keep: number[] = [rep];
    const rest: number[] = [];
    for (const i of members) {
      if (i === rep) continue;
      if (cos(rep, i) >= floor) keep.push(i);
      else rest.push(i);
    }
    if (rest.length === 0) return [keep];
    return [keep, ...splitByRep(rest)];
  };
  const cluster = (idx: number[]): number[][] => unionFind(idx).flatMap((g) => splitByRep(g));
  // 行 → 它被并到了谁（跨轮链式；最后一律解析到最终代表）。
  const hostOf = new Map<number, number>();
  let alive = pool.map((_, i) => i);
  for (let round = 0; round < SEMANTIC_MAX_ROUNDS; round += 1) {
    const groups = cluster(alive);
    if (groups.length >= alive.length) break;
    const next: number[] = [];
    for (const g of groups) {
      const rep = [...g].sort(rank)[0]!;
      next.push(rep);
      for (const i of g) if (i !== rep) hostOf.set(i, rep);
    }
    alive = next;
  }
  const finalRep = (i: number): number => {
    let cur = i;
    for (let guard = 0; guard < SEMANTIC_MAX_ROUNDS + 2; guard += 1) {
      const next = hostOf.get(cur);
      if (next === undefined) return cur;
      cur = next;
    }
    return cur;
  };
  const superseded: SemanticDedupPlan["superseded"] = [];
  const replaced = new Map<string, PersonaItem>();
  pool.forEach((it, i) => {
    if (!hostOf.has(i)) return;
    const rep = finalRep(i);
    if (rep === i) return;
    const by = pool[rep]!;
    replaced.set(it.itemId, {
      ...it,
      validTo: now,
      supersededBy: by.itemId,
      supersededReason: "semantic:duplicate",
      updatedAt: now,
    });
    superseded.push({
      itemId: it.itemId,
      by: by.itemId,
      reason: "semantic:duplicate",
      similarity: Number(cos(i, rep).toFixed(4)),
    });
  });
  if (replaced.size === 0) return { items, superseded, clusters: alive.length };
  return { items: items.map((it) => replaced.get(it.itemId) ?? it), superseded, clusters: alive.length };
}
export interface LifecyclePlan {
  items: PersonaItem[];
  degraded: string[];
  frozen: string[];
}

/** 降级/冻结：按「无新证据天数」与矛盾计数触发，均为状态迁移，不删除。 */
export function planLifecycle(items: PersonaItem[], now: string, cfg: SoulMaintenanceConfig): LifecyclePlan {
  const degraded: string[] = [];
  const frozen: string[] = [];
  const out = items.map((it) => {
    if (it.state === "frozen" || it.state === "merged") return it;
    // 已被结论合并取代的行（validTo 非空、state 仍是 active/degraded）不参与生命周期：
    // 否则冻结会把 validTo 改写成此刻，复活又把它删掉，取代结论被状态机悄悄撤销（A1 Round19）。
    if (typeof it.validTo === "string" && it.validTo !== "") return it;
    const days = daysSince(it.lastEvidenceAt, now);
    const contradictions = it.contradictions ?? 0;
    if (contradictions >= cfg.freezeContradictions || days > cfg.freezeAfterDays) {
      frozen.push(it.itemId);
      return freezeItem(it, now);
    }
    if (days > cfg.degradeAfterDays) {
      degraded.push(it.itemId);
      return {
        ...it,
        state: "degraded" as PersonaItemState,
        // 降级是「状态迁移」，不是每 tick 再打一次折：已 degraded 的行保持权重。
        // 否则每次维护都 ×degradeWeightFactor，权重会单调塌向 0，分数永远回不到稳态。
        weight: it.state === "degraded" ? it.weight : round3(it.weight * cfg.degradeWeightFactor),
        updatedAt: now,
      };
    }
    return it;
  });
  return { items: out, degraded, frozen };
}

/**
 * 冻结（S3）：状态迁移 + 权重×0.5 + validTo=此刻，不删除。
 * validTo 让读侧能判断「这行从什么时候起不再参与注入」，而不必靠 state 猜。
 * 权重折半是「退出前的分量」计入后续质量分配，避免冻结行的历史权重继续占额。
 */
export function freezeItem(item: PersonaItem, now: string, factor = 0.5): PersonaItem {
  // 已经被取代过的行保留原来的失效时刻：冻结是「从现在起不再注入」，
  // 不是「把历史上的失效时间改写成今天」——审计面靠 validTo 排序（A1 Round19）。
  const validTo = typeof item.validTo === "string" && item.validTo !== "" ? item.validTo : now;
  return { ...item, state: "frozen", weight: round3(item.weight * factor), validTo, updatedAt: now };
}

/** 复活：出现新证据即回到 active，权重回到至少 0.5（但不继承冻结前的虚高）。 */
export function planRevive(item: PersonaItem, now: string, evidenceIds: string[]): PersonaItem {
  const revived: PersonaItem = {
    ...item,
    state: "active",
    weight: Math.max(item.weight, 0.5),
    // 证据时间由调用方用 advanceEvidenceClock 推进：复活是状态变化，不是「现在又有了新证据」。
    updatedAt: now,
    evidenceIds: Array.from(new Set([...item.evidenceIds, ...evidenceIds])),
    contradictions: 0,
  };
  // 复活即重新参与注入：失效期末端必须清掉，否则读侧仍按「已过期」处理。
  delete revived.validTo;
  // A1 Round24：复活必须同时清掉漂移史。否则同一次 measureDrift 立刻拿旧史判「连续 8 次低于阈值 →
  // freeze」，复活与冻结在相邻 tick 内互相抵消（复核复现 5 轮 5/5 freeze）；漂移史是「这一次判断之前
  // 的证据」的历史，证据门已经换了（有新的 ep-* 支撑），旧漂移史对它不再成立。
  delete revived.driftHistory;
  return revived;
}

/** 矛盾：计数 +1，达阈值冻结；由「同一层出现反向主张」或用户明确否定触发。 */
export function planContradiction(item: PersonaItem, now: string, cfg: SoulMaintenanceConfig, note?: string): PersonaItem {
  const contradictions = (item.contradictions ?? 0) + 1;
  const freeze = contradictions >= cfg.freezeContradictions;
  const base = freeze ? freezeItem(item, now) : item;
  return {
    ...base,
    contradictions,
    updatedAt: now,
    meta: { ...(item.meta ?? {}), lastContradiction: note ?? "", lastContradictionAt: now },
  };
}

// ---------------------------------------------------------------- 渲染

/**
 * 层内渲染序：
 *  - boundary：按 scope 稳定分组（scope 内 weight desc）
 *  - values：weight desc（取舍的可信度）
 *  - 其余：weight desc，degrated 排在后
 */
export interface RenderAttention {
  /** 当前情绪对象（可为空：只有方向时也生效）。 */
  object?: string;
  focus?: "self" | "conflict" | "repair" | "none";
}

/** focus 对应的历史条目种类（meta.historyKind）。 */
const FOCUS_KIND: Record<"self" | "conflict" | "repair", string> = {
  self: "failure",
  conflict: "conflict",
  repair: "repair",
};

/**
 * 情绪对渲染序的确定性加权：同方向种类 +0.25、同对象再加 +0.1。
 * 量级按生产权重间距定：关系层 repair 0.8 / review 0.75 / failure 0.7 / conflict 0.6，
 * 0.25 足以让「当下情绪指向的那一类」越过一档，但不足以越过两条以上无关条目。
 * 只改「先看见哪条」，不改条目本身、不改准入、不改存储权重；boundary 红线层不参与。
 */
const ATTENTION_KIND_BOOST = 0.25;
const ATTENTION_OBJECT_BOOST = 0.1;

function attentionBoost(item: PersonaItem, attention?: RenderAttention): number {
  const focus = attention?.focus ?? "none";
  if (focus === "none") return 0;
  let boost = 0;
  const object = (attention?.object ?? "").trim();
  if (object !== "" && item.text.includes(object)) boost += ATTENTION_OBJECT_BOOST;
  const kind = String((item.meta ?? {}).historyKind ?? "");
  if (kind !== "" && kind === FOCUS_KIND[focus]) boost += ATTENTION_KIND_BOOST;
  return boost;
}

/**
 * 已失效（validTo 非空）：state 语义之外的第二个判据。
 * 冻结也写 validTo，但冻结同时改了 state，所以判定顺序必须是「先 state、后 validTo」——
 * 先按 state 过滤（frozen/merged 天然不渲染），再按 validTo 过滤（结论合并取代的行 state 仍是 active）。
 *
 * 导出供 worker 漂移段复用（P1-2 残留）：渲染序与漂移候选必须是同一套失效判据，
 * 否则被取代的行仍在漂移预算里被降级/冻结并多写账本，读侧却看不到它。
 */
export function hasValidTo(item: PersonaItem): boolean {
  return typeof item.validTo === "string" && item.validTo !== "";
}

export function orderForRender(layer: SoulLayer, items: PersonaItem[], opts?: { attention?: RenderAttention }): PersonaItem[] {
  const visible = items.filter((i) => (i.state === "active" || i.state === "degraded") && !hasValidTo(i));
  const byState = (a: PersonaItem, b: PersonaItem) => stateRank(a.state) - stateRank(b.state);
  if (layer === "boundary") {
    return [...visible].sort(
      (a, b) => scopeRank(a) - scopeRank(b) || byState(a, b) || b.weight - a.weight,
    );
  }
  const attention = opts?.attention;
  const score = (i: PersonaItem) => i.weight + attentionBoost(i, attention);
  return [...visible].sort((a, b) => byState(a, b) || score(b) - score(a) || a.itemId.localeCompare(b.itemId));
}

function stateRank(s: PersonaItemState): number {
  return s === "active" ? 0 : s === "degraded" ? 1 : 2;
}

function scopeRank(i: PersonaItem): number {
  const scope = String((i.meta ?? {}).scope ?? "");
  if (scope === "universal") return 0;
  if (scope === "project") return 1;
  if (scope === "client") return 2;
  return 3;
}

/** 红线层不参与渲染预算裁剪（不变量集：少一条=多一次越界）。上限由 maxItems 兜底。 */
export const BUDGET_EXEMPT_LAYERS: ReadonlySet<SoulLayer> = new Set<SoulLayer>(["boundary"]);

export function layerUsedChars(layer: SoulLayer, items: PersonaItem[]): number {
  return items
    .filter((i) => i.layer === layer && (i.state === "active" || i.state === "degraded"))
    .reduce((n, i) => n + i.text.length, 0);
}

/**
 * 预算渲染：返回渲染行 + 显式省略清单。宁可少注入，也不静默砍——
 * 现有 soul-assembler 用 480 字预算尾丢 6 条且零记录，是本次改造要治的坑。
 */
export function renderLayerWithBudget(
  layer: SoulLayer,
  items: PersonaItem[],
  cfg: SoulMaintenanceConfig,
  opts?: {
    header?: string;
    degradedTail?: boolean;
    attention?: RenderAttention;
    /** 情绪放大相关层时显式覆盖预算/条数（缺省=配置值）。 */
    budgetChars?: number;
    maxItems?: number;
  },
): { text: string; report: SoulBudgetReport } {
  const budget = opts?.budgetChars ?? cfg.budget[layer] ?? 0;
  // 红线层免裁剪：它是「不变量集」，少渲染一条就是多一次越界的机会；上限由 maxItems 兜住。
  const exempt = BUDGET_EXEMPT_LAYERS.has(layer);
  // 按层过滤放在函数内部：调用方传全量也不会把别的层塞进本段（否则同一批条目会在每个标题下重复一遍）。
  const layerItems = items.filter((i) => i.layer === layer);
  const ordered = orderForRender(layer, layerItems, { attention: opts?.attention });
  const omitted: SoulBudgetReport["omitted"] = [];
  const lines: string[] = [];
  // maxItems 是池子上限的渲染侧兜底：免裁剪层（红线）不设预算，但也不允许无界膨胀。
  const cap = opts?.maxItems ?? cfg.maxItems[layer] ?? 0;
  let used = 0;
  for (const it of ordered) {
    // 关系史里的信任方向不能只存 meta：注入文本必须让人一眼看出是「更信」还是「更防」，
    // 否则同一句原话在升/降两侧读起来一样，账本有 direction、人格里却看不出来。
    const dir = layer === "relationship" ? it.meta?.direction : undefined;
    const trust = dir === "up" ? "（信任↑）" : dir === "down" ? "（信任↓）" : "";
    // 承诺兑现不能只留 meta：注入里必须能看出后来做到了还是没做到。
    const fulfillment = it.meta?.fulfillment;
    const kept = fulfillment === "kept" ? "（后来做到了）" : fulfillment === "broken" ? "（后来没做到）" : "";
    const line = `- ${it.text}${trust}${kept}`;
    // voice 的 few-shot 是「我怎么说话」的直接证据：挂在条目下的真实原话，
    // 比任何形容词都更能让模型改口吻。渲染成缩进引用，且计入预算（不能白嫖）。
    const quotes: string[] = [];
    if (layer === "voice") {
      const raw = (it.meta ?? {}).fewShot;
      if (Array.isArray(raw)) {
        for (const q of raw.slice(0, cfg.voiceFewShotPerItem ?? 2)) {
          const text = typeof q === "string" ? q : typeof (q as { quote?: unknown })?.quote === "string" ? String((q as { quote: string }).quote) : "";
          if (text.trim() !== "") quotes.push(`  - 「${text.trim()}」`);
        }
      }
    }
    const block = [line, ...quotes].join("\n");
    const blockChars = block.length;
    if (cap > 0 && lines.length >= cap) {
      omitted.push({
        itemId: it.itemId,
        text: it.text,
        chars: line.length,
        reason: it.state === "degraded" ? "degraded_tail" : "max_items",
      });
      continue;
    }
    if (!exempt && budget > 0 && used + blockChars > budget) {
      omitted.push({
        itemId: it.itemId,
        text: it.text,
        chars: blockChars,
        reason: it.state === "degraded" ? "degraded_tail" : "budget",
      });
      continue;
    }
    lines.push(block);
    used += blockChars;
  }
  // 承诺保底（2026-11-06）：self 层被失败/复盘占满预算时，「我答应自己」按权重排在最后会被
  // 静默裁掉——库里长出了承诺，注入里却一个字没有，等于人格没长。承诺是义务不是次要记忆，
  // 至少渲染一条（权重最高、最新）；越预算也显式计入 used，不做无声的取舍。
  // 事件史的承诺以「我答应过自己」开头，LLM 改写的以「我答应自己」开头。只认后者会把
  // 已经核对过兑现的那条挤出注入，读的人只看见一条没有 kept/broken 的旧说法。
  // 不能用「行文本里出现答应」判断已经渲染：失败/复盘的引文里常有这四个字，
  // 会让保底短路，兑现过的承诺继续被 max_items 裁掉。
  const isPromise = (it: PersonaItem) => it.meta?.historyKind === "promise" || /^我答应过?自己/.test(it.text);
  const already = ordered.some((it) => isPromise(it) && lines.some((l) => l.includes(it.text.slice(0, 24))));
  if (layer === "self" && !already) {
    const promise = ordered.find((it) => it.meta?.historyKind === "promise" && it.meta?.fulfillment)
      ?? ordered.find(isPromise);
    if (promise) {
      const fulfillment = promise.meta?.fulfillment;
      const kept = fulfillment === "kept" ? "（后来做到了）" : fulfillment === "broken" ? "（后来没做到）" : "";
      const line = `- ${promise.text}${kept}`;
      lines.push(line);
      used += line.length;
    }
  }
  // 非可见态也记账（便于审计「为什么不注入」）。
  for (const it of layerItems) {
    if (it.state === "frozen" || it.state === "merged") {
      omitted.push({ itemId: it.itemId, text: it.text, chars: it.text.length, reason: it.state });
    } else if (hasValidTo(it)) {
      // 结论合并取代的行：state 仍是 active，只有 validTo 说明它不再进注入。
      omitted.push({ itemId: it.itemId, text: it.text, chars: it.text.length, reason: "superseded" });
    }
  }
  const header = opts?.header ?? layerHeader(layer);
  const body = lines.length > 0 ? `${header}\n${lines.join("\n")}` : "";
  return {
    text: body,
    report: { layer, usedChars: used, budgetChars: budget, rendered: lines.length, omitted },
  };
}

export function layerHeader(layer: SoulLayer): string {
  switch (layer) {
    case "voice":
      return "## 我的说话方式";
    case "identity":
      return "## 我是谁";
    case "self":
      return "## 我对自己";
    case "values":
      return "## 我在冲突里站哪边";
    case "boundary":
      return "## 我不做的事";
    case "relationship":
      return "## 我和他的关系";
    case "human":
      return "## 关于你";
    case "narrative":
      return "## 我的来路";
    default:
      return "";
  }
}

/** 完整人格段（注入用）：只渲染注入层，按固定顺序；空层不占位。 */
export function renderPersonaBlock(
  items: PersonaItem[],
  cfg: SoulMaintenanceConfig,
  opts?: { attention?: RenderAttention },
): { text: string; reports: SoulBudgetReport[] } {
  const order: SoulLayer[] = ["voice", "identity", "self", "values", "boundary", "relationship", "narrative", "human"];
  const parts: string[] = [];
  const reports: SoulBudgetReport[] = [];
  // 情绪不只重排，还放大「它指向的那一层」的注意力预算（FAtiMA/OCC 一类评价模型里情绪本就是
  // 调度变量）：自我向情绪给 self 层 +50% 预算与条数，关系向情绪给 relationship 层 +50%。
  // 放大有上限（条数翻倍封顶）且只在该层有条目时生效；无有效对象=不放大。
  const focus = opts?.attention?.focus ?? "none";
  const focusLayer: SoulLayer | null = focus === "self" ? "self" : focus === "conflict" || focus === "repair" ? "relationship" : null;
  for (const layer of order) {
    if (!isInjectedLayer(layer)) continue;
    const layerItems = items.filter((i) => i.layer === layer);
    if (layerItems.length === 0) continue;
    const scale = focusLayer === layer;
    const scaled = (n: number) => (scale && n > 0 ? Math.min(Math.round(n * 1.5), n * 2) : undefined);
    const { text, report } = renderLayerWithBudget(layer, layerItems, cfg, {
      attention: opts?.attention,
      budgetChars: scaled(cfg.budget[layer] ?? 0),
      maxItems: scaled(cfg.maxItems[layer] ?? 0),
    });
    reports.push(report);
    if (text) parts.push(text);
  }
  return { text: parts.join("\n\n"), reports };
}

/** 从 core_memory 槽正文拆行（兼容既有弹头与空行）。 */
export function splitSlotLines(content: string | null | undefined): string[] {
  if (!content) return [];
  return content
    .split(/\r?\n/u)
    .map((l) => stripBullet(l).trim())
    .filter((l) => l.length > 0);
}

export function daysSince(iso: string, now: string): number {
  const a = Date.parse(iso);
  const b = Date.parse(now);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return (b - a) / 86_400_000;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}
function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export { failedCodes };
