/**
 * I 遗忘 · 打分：`significance × priority × decay(age) × activation(reuse)` → 高价值/常被取用者保留、
 * 低分且超期归档（软删）。activation 无取用历史时恒 1（逐位回到旧打分）。
 * 纯逻辑、可单测、阈值配置化（memory.forgetting）。归档优先于删除（宁漏勿多）。
 */
import type { MemoryRecord } from "../../record/l1-writer.js";
import { salienceBoostWithRefs } from "../feeling/appraisal.js";
import { identityFactMatchesCorpus } from "../identity-discovery.js";

export interface ForgettingConfig {
  enabled: boolean;
  /** 时间衰减 λ（越大忘得越快）。保守默认，宁漏不多忘 */
  lambda: number;
  /** GROW-EVO P3（§3.1）：闪光灯记忆调制 k——effectiveλ = λ×(1-k×arousal)。
   *  缺省 0 = 逐位现状；生产 0.3。config 解析层 clamp [0, 0.9]（防 λ→0/负）。 */
  arousalRetention: number;
  /** 归档分数阈值：低于此值且 age 超 minAgeDays 才归档 */
  lowThreshold: number;
  /** 至少经过多少天才可归档（防刚写就归档） */
  minAgeDays: number;
  /** 单次最多归档条数（护栏） */
  maxPerRun: number;
  /** P2（spec F14）：refs 遗忘保护——coreRefs/personRefs 指向仍 active 锚、identityRefs 指向
   *  现行身份事实切片的记录不进归档候选；保护前重验 refs 有效性（悬空不保护，防永生记忆）。
   *  缺省 false = 逐位现状。 */
  refProtection: boolean;
  /** D-4（2026-09-22 拍板）：周期性事实遗忘保护——metadata.recurrence（normalize 形状）
   *  的记录不进归档候选；缺省 false = 逐位现状。 */
  recurrenceProtection: boolean;
  /** 2026-11-04：importance retention 乘子 k（缺省 0.2）。importance（1–10）是价值维度，
   *  与 significance（情绪显著性）正交——此前完全没参与遗忘判定。factor 见 importanceFactor()；
   *  clamp [0, 0.5]（k>0.5 会让低重要度记录被过度惩罚）。k=0 = 逐位回到旧打分。 */
  importanceRetention?: number;
  /**
   * 2026-12-07：取用强度（ACT-R 激活）进遗忘打分——总开关，缺省 true。
   * false = 整条激活因子短路为 1 且 scoreFor 不做乘法 = 逐位回到改动前打分（回滚杆）。
   */
  activationEnabled?: boolean;
  /** 激活增益上界：factor = 1 + activationGain × reuse/(1+reuse) ∈ [1, 1+gain]；缺省 3。 */
  activationGain?: number;
  /** 激活半衰期（天）：一次取用的权重每过一个半衰期减半；缺省 90。 */
  activationHalfLifeDays?: number;
}

export const DEFAULT_FORGETTING_CONFIG: ForgettingConfig = {
  enabled: true,
  lambda: 0.01,
  arousalRetention: 0,
  lowThreshold: 0.12,
  minAgeDays: 30,
  maxPerRun: 100,
  refProtection: false,
  recurrenceProtection: false,
  importanceRetention: 0.2,
  // 2026-12-07：取用强度默认开；无取用历史时 factor 恰好 1（逐位不变）。
  activationEnabled: true,
  activationGain: 3,
  activationHalfLifeDays: 90,
};

/**
 * P2（spec F14）：遗忘保护 refs 重验——metadata.coreRefs/personRefs 命中 active 锚名集
 * （theme label ∪ person label/alias）或 identityRefs 命中现行身份事实切片集 → true。
 * 悬空 refs（锚已退休/身份事实已被修订替换）不保护——F14 的排除必须以重验后的有效引用为准。
 */
export function isRefProtected(metadata: unknown, anchorNames: ReadonlySet<string>, identityFacts: ReadonlySet<string>): boolean {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return false;
  const meta = metadata as Record<string, unknown>;
  for (const key of ["coreRefs", "personRefs"] as const) {
    const refs = meta[key];
    if (Array.isArray(refs) && refs.some((r) => typeof r === "string" && anchorNames.has(r))) return true;
  }
  // F-EV13-1：identityRefs 对现行事实行模糊匹配（措辞断链修复）；旧 20 字切片引用向后兼容
  //（fact[0:12] ⊂ ref 恒真）。双向匹配：引用可能是事实片段或含事实的行。
  const irefs = meta.identityRefs;
  if (Array.isArray(irefs) && irefs.some((r) => typeof r === "string" &&
    [...identityFacts].some((f) => identityFactMatchesCorpus(f, r) || identityFactMatchesCorpus(r, f)))) return true;
  return false;
}

function priorityOf(m: MemoryRecord): number {
  // -1 = 全局死规则（绝不归档）；0..100 正常
  if (m.priority === -1) return 1.0; // 视为最高，不归档
  if (typeof m.priority === "number" && m.priority >= 0) return Math.min(m.priority / 100, 1);
  return 0.5;
}

function significanceOf(m: MemoryRecord): number {
  // 审计修复 A2：soul 字段存于 MemoryRecord 顶层（l1-writer P2a/P0），
  // 之前只读 metadata.significance → 恒 0.5，显著性×时间衰减形同虚设。
  // 现在顶层优先，metadata 兼容兜底。
  const top = m as unknown as { significance?: number; valence?: number };
  if (typeof top.significance === "number") return Math.min(Math.max(top.significance, 0), 1);
  if (typeof top.valence === "number") return Math.min(Math.abs(top.valence), 1);
  const meta = m.metadata && typeof m.metadata === "object" ? (m.metadata as Record<string, unknown>) : {};
  const s = meta.significance;
  if (typeof s === "number") return Math.min(Math.max(s, 0), 1);
  const v = meta.valence;
  if (typeof v === "number") return Math.min(Math.abs(v), 1);
  return 0.5;
}

/**
 * 重巩固（reconsolidation）抗遗忘加成（H 设计§4）：被回忆过的记忆更难被遗忘。
 * recallCountBoost = min(recall_count, 5) * 0.02（每次回忆 +2%，封顶 +10%——宁缺勿滥，
 * 不会把一条本该忘的记忆硬顶回保留区，只是让"常被用到的"在临界线上活下来）。
 */
export function recallCountBoost(m: MemoryRecord): number {
  const meta = m.metadata && typeof m.metadata === "object" ? (m.metadata as Record<string, unknown>) : {};
  const c = meta.recall_count;
  if (typeof c !== "number" || c <= 0) return 0;
  return Math.min(c, 5) * 0.02;
}

/**
 * 取用历史的读法：scheduler 的 mapL1RowToRecord 已把 metadata_json 解析进 metadata；
 * 但 runForgettingOnStore 直接把 queryL1Records 的**裸行**交给判定（metadata 只在 metadata_json
 * 字符串里）。这里对裸行做一次就地 JSON.parse——只是解析已读出的列，不新开查询；
 * 解析失败按「无历史」处理（factor=1，逐位回到旧打分）。
 */
function recallMetaOf(m: MemoryRecord): Record<string, unknown> {
  if (m.metadata && typeof m.metadata === "object" && !Array.isArray(m.metadata)) return m.metadata as Record<string, unknown>;
  const raw = (m as unknown as { metadata_json?: unknown }).metadata_json;
  if (typeof raw === "string" && raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      // 非法 JSON → 视为无历史（不抛错、不影响判定）
    }
  }
  return {};
}

/**
 * 2026-12-07：取用强度（ACT-R 激活）——让记牢与否取决于「用过几次」，而不只是「多久了」。
 *
 * 数据面现实（取证结论）：生产只在 l1_records.metadata_json 落两个标量——recall_count
 * （自增次数，sqlite.ts bumpRecallCount）与 last_recalled_at（最后一次取用 ISO，
 * memory-search.ts updateL1Metadata）。全仓没有 recall_log / recall_events 表，也没有
 * 历次取用时刻数组，因此这里取「次数近似」，而非 ACT-R 的事件级 Σ_j t_j^(-d)：
 * 事件级需要每次取用的真实时刻，缺了就只能把 count 摊成均匀间隔——那是伪造证据。
 *
 * reuse = recall_count × 2^(-ageOfLast / halfLifeDays)
 * 近似说明：用「最后一次取用」的新鲜度统一折算全部历史次数。方向保守——很久以前高频用过、
 * 之后再没碰过的行会被低估（这正是我们希望它更快淡出的情形），不会把没用的行顶成永生。
 *
 * 边界：
 * - 无 recall_count（或 <=0）且无可用 last_recalled_at → 0（无取用历史）。
 * - 只有 last_recalled_at 没有次数（旧行/局部写入）→ 按 1 次算：该行确实被取用过一次。
 * - last_recalled_at 在未来 / 不可解析 → 该时刻被忽略：不产生负年龄，也不给正向加成
 *   （宁缺勿滥——无法判断新鲜度就不加，绝不因时钟偏移把分数顶高）。
 * - halfLifeDays <= 0 → 不做新鲜度衰减（防除零/负半衰期把 reuse 抬到无穷）。
 */
export function activationReuse(m: MemoryRecord, now = Date.now(), halfLifeDays = 90): number {
  const meta = recallMetaOf(m);
  const rawCount = meta.recall_count;
  const count = typeof rawCount === "number" && Number.isFinite(rawCount) ? Math.floor(rawCount) : 0;
  const last = meta.last_recalled_at;
  let ageOfLast: number | null = null;
  if (typeof last === "string" && last) {
    const ts = new Date(last).getTime();
    if (!Number.isNaN(ts)) {
      const age = (now - ts) / 86_400_000;
      if (age >= 0) ageOfLast = age; // 未来时刻忽略，不产生负年龄
    }
  }
  if (ageOfLast === null) return 0;
  const times = count > 0 ? count : 1; // 只有 last_recalled_at → 按 1 次算
  const weight = halfLifeDays > 0 ? Math.pow(2, -ageOfLast / halfLifeDays) : 1;
  return times * weight;
}

/**
 * 取用强度因子：factor = 1 + gain × reuse/(1+reuse) ∈ [1, 1+gain]。
 * - 无取用历史（reuse = 0）→ 恰好 1：scoreFor 原样透传，输出与改动前逐位一致。
 * - reuse → ∞ 饱和到 1+gain：不设上限会把分数直接顶满、掩盖 λ 的作用。
 * - activationEnabled === false 或 gain <= 0 → 恒 1（回滚杆，单测显式对比）。
 */
export function activationFactor(
  m: MemoryRecord,
  cfg: ForgettingConfig = DEFAULT_FORGETTING_CONFIG,
  now = Date.now(),
): number {
  if (cfg.activationEnabled === false) return 1;
  const gain = Math.max(0, cfg.activationGain ?? 3);
  if (gain === 0) return 1;
  const reuse = activationReuse(m, now, cfg.activationHalfLifeDays ?? 90);
  if (!(reuse > 0)) return 1;
  return 1 + gain * (reuse / (1 + reuse));
}

/** GROW-EVO P3（§3.1）：arousal 双源读取（顶层优先、metadata 兜底、clamp [0,1]）——significanceOf 同款。 */
function arousalOf(m: MemoryRecord): number {
  const top = m as unknown as { arousal?: number };
  if (typeof top.arousal === "number") return Math.min(Math.max(top.arousal, 0), 1);
  const meta = m.metadata && typeof m.metadata === "object" ? (m.metadata as Record<string, unknown>) : {};
  const a = meta.arousal;
  if (typeof a === "number") return Math.min(Math.max(a, 0), 1);
  return 0;
}

/** 时间衰减（天） */
export function decay(ageDays: number, lambda: number): number {
  if (ageDays <= 0) return 1;
  return Math.exp(-lambda * ageDays);
}

function ageDaysOf(m: MemoryRecord & { timestamp_str?: string; occurred_at?: string; created_time?: string }, now = Date.now()): number {
  // v4#5 验证轮修复（2026-09-16 深夜，session-h 实锤）：遗忘年龄 = **记忆系统年龄**
  // （createdAt/created_time 起），非事件年龄。此前沿用 A2 的 occurred_at 优先链——
  // P2a 溯源落地后，occurred_at 越精确指向过去的事件，刚出生的记忆 decay 越低、越快
  // 被归档（occurred_at=2025-06 的新记忆出生 4 分钟被 forgetting tick 归档），两个
  // 子系统互相对抗、时间旅行召回失灵。语义边界：occurred_at 描述"事件多老"（检索的
  // 时间相关性维度），衰减输入是"记忆多老"（Ebbinghaus：自记忆形成起算）。
  // 无系统时间的旧形状回退旧链（A2 语义保持，逐位现状）。
  const sys = (m as unknown as { createdAt?: string }).createdAt || (m as unknown as { created_time?: string }).created_time;
  if (typeof sys === "string" && sys) {
    const ts = new Date(sys).getTime();
    if (!Number.isNaN(ts)) return Math.max(0, (now - ts) / 86_400_000);
  }
  // 审计修复 A2（时间锚同源）：顶层 occurred_at 是 P2a 权威字段，优先于 metadata/timestamps。
  const top = m as unknown as { occurred_at?: string };
  const meta = m.metadata && typeof m.metadata === "object" ? (m.metadata as Record<string, unknown>) : {};
  const t = top.occurred_at
    ?? meta.activity_start_time
    ?? meta.occurred_at
    ?? m.timestamps?.[0]
    // ADR-0025 C3：timestamp_start 已删列，末位回退取 timestamp_str（存量里逐位相等）。
    ?? m.timestamp_str;
  if (typeof t === "string" && t) {
    const ts = new Date(t).getTime();
    if (!Number.isNaN(ts)) return Math.max(0, (now - ts) / 86_400_000);
  }
  return 0;
}

/**
 * 2026-11-04：importance 双源读取（顶层优先、metadata 兜底、clamp [1,10]）。
 * 顶层 importance 是 l1_records 列（P2a 真实落库形状，生产 3334 行有值）；
 * metadata.importance 只兜底旧形状/兼容行。
 * 缺失（NULL/未评分，生产 997 行）→ undefined：**未评分不是低分**，不得借此加速归档。
 */
export function importanceOf(m: MemoryRecord): number | undefined {
  const clamp = (v: number): number => Math.min(Math.max(v, 1), 10);
  const top = m as unknown as { importance?: unknown };
  if (typeof top.importance === "number" && Number.isFinite(top.importance)) return clamp(top.importance);
  const meta = m.metadata && typeof m.metadata === "object" ? (m.metadata as Record<string, unknown>) : {};
  const imp = meta.importance;
  if (typeof imp === "number" && Number.isFinite(imp)) return clamp(imp);
  return undefined;
}

/**
 * importance retention 乘子：factor = clamp(1 + k×((imp-5.5)/4.5), 1-k, 1+k)。
 * - imp∈[1,10] → (imp-5.5)/4.5 ∈ [-1,+1]，线性映射到 [1-k, 1+k]；5.5 为中性点（factor=1）。
 * - k = clamp(cfg.importanceRetention ?? 0.2, 0, 0.5)：缺省 0.2（imp=10 → ×1.2，imp=1 → ×0.8，
 *   跨度 ±20%，足以改变临界线归属又不至于让任一维度一票否决）。
 * - imp 缺失（NULL）→ factor=1 中性：未评分既不奖励也不惩罚（避免对 997 行 NULL 误伤）。
 * - k=0 → 恒 1：逐位回到改动前的打分（本模块单测显式对比此基线）。
 */
export function importanceFactor(m: MemoryRecord, cfg: ForgettingConfig = DEFAULT_FORGETTING_CONFIG): number {
  const k = Math.min(Math.max(cfg.importanceRetention ?? 0.2, 0), 0.5);
  if (k === 0) return 1;
  const imp = importanceOf(m);
  if (imp === undefined) return 1;
  const raw = 1 + k * ((imp - 5.5) / 4.5);
  // 双端 clamp：imp 已被 clamp 到 [1,10] 时 raw 本就在界内，此处再做数值防御。
  return Math.min(Math.max(raw, 1 - k), 1 + k);
}

export function scoreFor(m: MemoryRecord, cfg: ForgettingConfig = DEFAULT_FORGETTING_CONFIG, now = Date.now()): number {
  // GROW-EVO P3（§3.1）：闪光灯调制——effectiveλ = λ×(1-k×arousal)，高唤醒衰减更慢。
  // k 缺省 0 → 恒等（逐位现状）；双 0.9 上限防 λ→0/负（clamp 在 config 解析层，此处再防）。
  const effectiveLambda = cfg.lambda * (1 - Math.min(0.9, cfg.arousalRetention) * arousalOf(m));
  // 2026-11-04：importance 以乘子参与「价值轴」——只缩放 decay 项，不叠加到 recallCountBoost
  //（boost 是重巩固信号，不该被重要度放大）。缺失/k=0 → factor=1，逐位保持旧行为。
  const core = significanceOf(m) * priorityOf(m) * importanceFactor(m, cfg) * decay(ageDaysOf(m, now), effectiveLambda);
  // 2026-12-07：取用强度乘进「价值轴」——被反复取用的记忆衰减得更慢（ACT-R 重巩固）。
  // factor ∈ [1, 1+gain]；无取用历史/开关关闭 → factor 恰为 1，core 原样透传（连乘法都不做），
  // 输出与改动前逐位一致（本模块单测显式对比此基线）。
  const activation = activationFactor(m, cfg, now);
  const base = (activation === 1 ? core : core * activation) + recallCountBoost(m);
  // 2026-11-04：sensitivity 不再参与遗忘打分（旧 sensitivityBias 缺省 0=空挂）。
  // 属性改作「不外泄/不注入」门：core/recall/sensitivity-policy.ts。
  return Math.min(1, base);
}

export type ForgetAction = "keep" | "archive";

/** 判定一条记忆是否该归档（低分且超期；全局规则/高价值/新记忆不清）。 */
export function classify(m: MemoryRecord, cfg: ForgettingConfig = DEFAULT_FORGETTING_CONFIG, now = Date.now()): ForgetAction {
  if (m.priority === -1) return "keep"; // 全局死规则
  const age = ageDaysOf(m, now);
  if (age < cfg.minAgeDays) return "keep";
  return scoreFor(m, cfg, now) < cfg.lowThreshold ? "archive" : "keep";
}

/**
 * 审计修复 B1/C：classify 的"价值参照"版——把调用方 values 的命中作为显著性 boost
 * 参与遗忘判定（feeling §3：价值命中 → 更难被遗忘）。values 为空/未启用时零影响，
 * 行为退化为 classify（宁缺毋滥；boost 只会让分数更高 → 更倾向 keep，不会多删）。
 */
export function classifyWithValues(
  m: MemoryRecord,
  values: Array<{ id: string; label: string; weight: number }>,
  cfg: ForgettingConfig = DEFAULT_FORGETTING_CONFIG,
  now = Date.now(),
  appraisalCfg?: import("../feeling/appraisal.js").AppraisalConfig,
): ForgetAction {
  if (m.priority === -1) return "keep";
  const age = ageDaysOf(m, now);
  if (age < cfg.minAgeDays) return "keep";
  const base = scoreFor(m, cfg, now);
  // C1（spec §2.2 遗忘层，B5 缓解）：salienceBoost 改 coreRefs 优先——
  // metadata.coreRefs ∩ 当前 fired values 命中 → boost；子串匹配降为
  // coreRefs 缺失时的兜底（appraisal.salienceBoostWithRefs 内部判定）。
  const boost = salienceBoostWithRefs(m as { content?: string; metadata?: unknown }, values, appraisalCfg);
  return base + boost < cfg.lowThreshold ? "archive" : "keep";
}

/** 分批吐出待归档记录 id（护栏 + 数量上限）。record_id 兜底运行时行形状（L1RecordRow）。 */
export function pickArchiveCandidates(
  memories: Array<MemoryRecord & { record_id?: string }>,
  cfg: ForgettingConfig = DEFAULT_FORGETTING_CONFIG,
  now = Date.now(),
): string[] {
  const ids: string[] = [];
  for (const m of memories) {
    if (classify(m, cfg, now) === "archive") ids.push(m.id ?? m.record_id ?? "");
    if (cfg.maxPerRun > 0 && ids.length >= cfg.maxPerRun) break;
  }
  return ids.filter(Boolean);
}
