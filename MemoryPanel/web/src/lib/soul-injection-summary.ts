/**
 * 注入统计的「未归因桶」与「端到端证明」摘要（R29）。
 *
 * 背景（r28c-a4 / r28e-a4）：真实插件行大多没有身份，租户口径恒 0，能看的事实全在集群级
 * unattributed 里；而 proof 的 sectionCardHashCount 只有在宿主重启、插件写出 cardHash 之后
 * 才可能 > 0。面板此前一个都不渲染，等于把「看得见」的部分藏起来。
 * 这里只做纯映射：0 不出现（不拿 0 冒充「没发生」），缺键不补 0（旧 Core/BFF 没有该段）。
 */
export interface UnattributedLike {
  sectionRead?: number;
  noCard?: number;
  emptySegment?: number;
  noSession?: number;
  cardBound?: number;
  cardBoundEmpty?: number;
  cardBoundFailed?: number;
  cleared?: number;
  unconfiguredCleared?: number;
  other?: number;
}

export type UnattributedKey = keyof UnattributedLike;

const ORDER: UnattributedKey[] = [
  'sectionRead',
  'noCard',
  'noSession',
  'emptySegment',
  'cardBound',
  'cardBoundEmpty',
  'cardBoundFailed',
  'cleared',
  'unconfiguredCleared',
  'other',
];

export interface UnattributedRow {
  key: UnattributedKey;
  count: number;
}

/** 非零桶按固定顺序列出；全零/缺段返回空数组（调用方据此整段不渲染）。 */
export function unattributedRows(u: UnattributedLike | undefined | null): UnattributedRow[] {
  if (!u) return [];
  const out: UnattributedRow[] = [];
  for (const key of ORDER) {
    const n = Number(u[key] ?? 0);
    if (Number.isFinite(n) && n > 0) out.push({ key, count: n });
  }
  return out;
}

export interface ProofLike {
  sectionReadCount?: number;
  textHashMatched?: number;
  sessionsWithProof?: number;
  sectionCardHashCount?: number;
}

export interface ProofSummary {
  /** 段行里带整卡 hash 的行数（= 可参与对账的分母） */
  sectionCardHashCount: number;
  /** 对账命中的会话数 */
  matched: number;
  /** 段读行总数（含宿主未上报 cardHash 的那些） */
  sectionReadCount: number;
  /**
   * true = 分母为 0 而段读行 > 0：宿主还没重启到会写 cardHash 的版本，
   * 此时「0 命中」不是失败证据——面板要明说，而不是显示「匹配 0」。
   */
  hostPending: boolean;
}

export function proofSummary(p: ProofLike | undefined | null): ProofSummary | null {
  if (!p) return null;
  const sectionReadCount = Number(p.sectionReadCount ?? 0);
  const sectionCardHashCount = Number(p.sectionCardHashCount ?? 0);
  const matched = Number(p.sessionsWithProof ?? 0);
  if (!Number.isFinite(sectionReadCount) || !Number.isFinite(sectionCardHashCount) || !Number.isFinite(matched)) {
    return null;
  }
  if (sectionReadCount === 0 && sectionCardHashCount === 0 && matched === 0) return null;
  return {
    sectionReadCount,
    sectionCardHashCount,
    matched,
    hostPending: sectionCardHashCount === 0 && sectionReadCount > 0,
  };
}

export interface RawReasonLike {
  [raw: string]: number | undefined;
}

export interface RawReasonRow {
  raw: string;
  count: number;
}

/**
 * A5r3：原始失败串按次数降序。byReason 只有四个桶，「parse 47 条」说不出是哪一种；
 * 原始串（bad_json / too_large / transport failure / …）才说得出。
 *
 * 边界：缺段（旧 Core）与空对象（窗口内没失败）都返回空数组——调用方据此不渲染，
 * 而不是显示「0 次失败」。负值/NaN 不当计数丢掉；同数按原始串字典序稳定排列，
 * 免得每次刷新顺序抖动。
 */
export function rawReasonRows(rec: RawReasonLike | undefined | null, limit = 5): RawReasonRow[] {
  if (!rec) return [];
  const rows: RawReasonRow[] = [];
  for (const raw of Object.keys(rec)) {
    const n = Number(rec[raw]);
    if (!Number.isFinite(n) || n <= 0) continue;
    rows.push({ raw, count: n });
  }
  rows.sort((a, b) => (b.count - a.count) || a.raw.localeCompare(b.raw));
  const cap = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0;
  return cap > 0 ? rows.slice(0, cap) : rows;
}

export interface ScanTruncatedLike {
  journal?: boolean;
  plugin?: boolean;
  pluginBytesSkipped?: number;
}

export interface TruncationSummary {
  /** 任一为 true：上面所有计数都只是下界。 */
  truncated: boolean;
  /** journal 被截断（Core 注入日志读不全）。 */
  journal: boolean;
  /** 插件证据日志有文件被整字节跳过。 */
  plugin: boolean;
  /** 被跳过的插件日志字节数（plugin 为 false 时恒 0）。 */
  pluginBytesSkipped: number;
}

/**
 * A5r3：截断自陈。缺段即旧 Core → null（调用方不渲染，绝不假装「没截断」）。
 * 有段时三项一并给出：只说「被截断」而不说跳过了多少字节，读者没法判断影响面。
 */
export function truncationSummary(t: ScanTruncatedLike | undefined | null): TruncationSummary | null {
  if (!t) return null;
  const journal = t.journal === true;
  const plugin = t.plugin === true;
  const skipped = Number(t.pluginBytesSkipped);
  return {
    truncated: journal || plugin,
    journal,
    plugin,
    pluginBytesSkipped: Number.isFinite(skipped) && skipped > 0 ? Math.floor(skipped) : 0,
  };
}

