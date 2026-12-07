/**
 * 特质稳态（homeostasis）：轴只漂不回归的补丁——读侧按半衰期向 seed 收敛。
 *
 * 病灶：「trait-drift.ts」的 driftTraits 只有「净票 → tanh → 步长 → L1 归一」，
 * 整份算法没有时间维度。一次强刺激把某根轴推走之后，没有任何项把它拉回来，
 * 于是性格只能单向漂移——被推高之后永远比推高前更"像那样"，时间不参与任何计算。
 *
 * 为什么回 seed 而不是回 0：seed_state_json（traits.ts 的 seedStateFromSeeds）是
 * 她声明「我是谁」的 set-point。回 0 等于把这份声明抹掉——一个设定成「严谨」的人
 * 被一次意外推高 openness，衰减到 0 之后不是变回自己，而是变成没有任何性格的空白。
 * 回归的终点必须是她自己声明的样子，不是坐标原点。
 *
 * 为什么在写侧、且库里存「已含衰减的真实值」：读侧投影（库里只存累积原始值、读出来才乘
 * 因子）在这里会失效——每次新漂移都把 updatedAt 重置，衰减因子回到 1，于是任何活跃租户的
 * 六轴永远停在饱和值，等于从不回归；而只累积不衰减的值会永远停在最后一次写入的时刻，
 * 静默期看不出回归。正解是每次写之前先按 (now 减上次写入时刻) 衰减、再叠加本轮漂移，
 * 库里的值因此恒等于「到此刻为止已含衰减的状态」，读侧直接读、不再乘因子，没有二次衰减。
 * （mood 用读侧衰减是因为它存的是脉冲读数而非累加器：脉冲本该随年龄变淡，新脉冲是替换
 * 而不是相加，两者不是同一种数据。）
 *
 * 量化精度（2026-12-07，与 person-state.ts 的 clampUnit 同源）：**回淡这一步的量化精度必须远小于
 * 单个 tick 的衰减量**，否则回淡会静默停摆——功能名义存在、实际失效。半衰期 60 天、tick 10 分钟时，
 * 每 tick 系数只有 1 − 2^(−10min/60d) ≈ 8.02e-5：偏离 0.1 的轴每 tick 只该动 8.0e-6，量化到 1e-4 就
 * 被舍回原值；而 worker 回写时把 updatedAt 推到 now，下一 tick 又从零起算——于是永远不动。
 * 同一类缺陷在 person-state 上表现为「0.58 走 120 天一天没掉」。所以这里取 1e-10。
 */

import { SOUL_AXES, clamp, emptyAxisVector, type AxisVector } from "./traits.js";

/**
 * 回归半衰期：60 天没有新证据，偏离回到一半。
 * 与 TRAIT_LABEL_RETIRE_DAYS 同刻度——两个月是这份人格里「一段时间」的默认单位。
 */
export const TRAIT_HOMEOSTASIS_HALF_LIFE_DAYS = 60;

const DAY_MS = 86_400_000;

/**
 * 回淡这一步的量化精度（小数位）。理由见文件头「量化精度」段：1e-10 比生产 tick（10 分钟）下的
 * 单 tick 衰减量（≈8e-5）小四个数量级以上，同时仍是可读、可比对的十进制值。
 * 与 person-state.ts 的 clampUnit 同源（那条轴值域 [0,1]，这里 [-1,1]）。
 * 注意：这里**不使用** trait-drift.ts 的 round4（1e-4）——那是「叠加证据」那一步的精度，
 * 不是「按时间缩偏离量」这一步的精度（各文件各有一份 round4，互不影响）。
 */
const TRAIT_DECAY_DECIMALS = 10;

/** 回淡专用：夹到 [-1,1] 后保留 10 位小数。与 person-state.ts 的 clampUnit 同源。 */
function tidyAxis(n: number): number {
  return Number(clamp(n, -1, 1).toFixed(TRAIT_DECAY_DECIMALS));
}

/**
 * 只拷 SOUL_AXES 六列：脏输入里的额外键不跟着进结果。
 *
 * 非有限值（NaN / ±Infinity）不是「可用的原值」：按中性 0 处理并计数回传。
 * 为什么必须显式处理：tidyAxis 走 clamp，而 clamp 对非有限值返回 lo —— 一根 NaN 轴会被
 * 静默写成 -1（该维度的最负端），既不是事实也不是中性，还会被下游 drift 当真值继续沿用。
 * 这是「原值拷贝」这一支唯一允许偏离原值的地方，计数让调用方能把它记进日志。
 */
function sanitizeAxes(source: AxisVector): { state: AxisVector; sanitized: number; invalid: Set<string> } {
  const out = emptyAxisVector();
  const invalid = new Set<string>();
  let sanitized = 0;
  for (const axis of SOUL_AXES) {
    const value = source[axis];
    if (typeof value === "number" && Number.isFinite(value)) {
      out[axis] = value;
    } else {
      out[axis] = 0;
      sanitized += 1;
      invalid.add(axis);
    }
  }
  return { state: out, sanitized, invalid };
}

export interface TraitHomeostasisResult {
  /** 衰减后的状态；未应用时是 state 的副本（值不变）。 */
  state: AxisVector;
  /** 2^(-elapsedDays / halfLifeDays)；未应用时为 1。 */
  factor: number;
  /** now 与 updatedAt 的天数差；时间不可判定时为 0。 */
  elapsedDays: number;
  /** 是否真的乘了衰减因子。 */
  applied: boolean;
  /** 输入里有几根轴是非有限值、被按中性 0 处理（正常数据恒为 0）。 */
  sanitized: number;
}

/**
 * 把 state 沿「state → seed」方向按经过的时间衰减：
 * factor = 2^(-elapsedDays / halfLifeDays)；
 * effective[axis] = clamp(seed[axis] + (state[axis] - seed[axis]) * factor, -1, 1)，
 * 取 TRAIT_DECAY_DECIMALS（10）位小数——精度必须远小于单 tick 衰减量，否则回淡静默停摆（见文件头）。
 * state[axis] === seed[axis] 的轴不过 tidyAxis，直接留原值（恒等，不引入浮点扰动）。
 *
 * 纯函数：零 IO、零时钟（now 由外部传入）、同输入同输出，不修改入参。
 * 时间判不出来（updatedAt 缺失 / 不可解析 / 晚于 now / elapsedDays ≤ 0 / 半衰期非法）
 * 时一律 applied=false 并原样返回 state——宁可不动，也不拿坏时间戳瞎猜。
 *
 * 非有限值的轴（NaN / ±Infinity，state 与 seed 两侧都算）在结果 sanitized 里计数；两侧处置不同：
 * - state 侧坏值按中性 0 处理：一次脏读不能变成该维度的极端人格，中性是唯一站得住的替身；
 * - seed 侧坏值让该轴**不参与回淡**（保留 state 原值）：set-point 未知时按 0 收敛等于发明一个
 *   「她本该中性」的锚点，比不动更具误导性。
 * 任其走 clamp 会被写成 -1（clamp 对非有限值返回 lo），这是必须显式处理的原因。
 */
export function decayTraitsTowardSeed(
  state: AxisVector,
  seed: AxisVector,
  opts: { now: string; updatedAt?: string | null; halfLifeDays?: number },
): TraitHomeostasisResult {
  const halfLifeDays = opts.halfLifeDays ?? TRAIT_HOMEOSTASIS_HALF_LIFE_DAYS;
  const nowMs = Date.parse(opts.now);
  const updatedMs = opts.updatedAt == null ? Number.NaN : Date.parse(opts.updatedAt);
  const cleanState = sanitizeAxes(state);
  const cleanSeed = sanitizeAxes(seed);
  const base = cleanState.state;
  const seedAxes = cleanSeed.state;
  const sanitized = cleanState.sanitized + cleanSeed.sanitized;
  // 下面三支（时间判不出 / elapsed ≤ 0 / 单轴 state === seed）都是原值拷贝或恒等：
  // 一律不过 tidyAxis——它会把高于第 10 位的精度截断，等于给「这一步没动」凭空加浮点扰动。
  if (!Number.isFinite(nowMs) || !Number.isFinite(updatedMs)) {
    return { state: base, factor: 1, elapsedDays: 0, applied: false, sanitized };
  }
  const elapsedDays = (nowMs - updatedMs) / DAY_MS;
  if (elapsedDays <= 0 || !Number.isFinite(halfLifeDays) || halfLifeDays <= 0) {
    return { state: base, factor: 1, elapsedDays: Math.max(0, elapsedDays), applied: false, sanitized };
  }
  const factor = 2 ** (-elapsedDays / halfLifeDays);
  const out = { ...base };
  for (const axis of SOUL_AXES) {
    // seed 这根轴是坏的：set-point 未知。此时不能按 0 收敛——那是凭空发明一个
    // 「她本该是中性的」的锚点，一小时就能把真实取值拖走。未知就不动，只计数。
    if (cleanSeed.invalid.has(axis)) continue;
    const delta = base[axis] - seedAxes[axis];
    // 该轴 state === seed：数学结果就是恒等，直接留原值，绝不过 tidyAxis
    // （否则 seed 里高于第 10 位的精度会被截断，改变「原值拷贝」这一支的语义）。
    if (delta === 0) continue;
    out[axis] = tidyAxis(seedAxes[axis] + delta * factor);
  }
  return { state: out, factor, elapsedDays, applied: true, sanitized };
}
