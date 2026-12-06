/**
 * 场景标签账本（append-only JSONL，不落库、不动 schema）。
 *
 * 用途：判据4「会学习」里的**标签净增长**需要一个可计量对象。系统里真实存在的
 * 「标签」是 L2 场景块 META 的 `keywords:` 行（`scene-keywords.ts` 归一口径、
 * `scene-format.ts:47` 解析、auto-recall 命中注入用）。但它没有历史——
 * 每轮改写覆盖 META，谁也说不出「这周多了哪些标签、丢了哪些」。
 *
 * 这里在每次抽取读到块时，若该块关键词集合与上一次快照不同，追加一行快照；
 * 读取侧按窗口给出 first/last 集合与新增/消失，净增长可算。
 *
 * 约束：只追加；写失败 fail-open（留证不能反噬抽取）。
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

export interface TagSnapshotRecord {
  ts: string;
  block: string;
  keywords: string[];
}

export function appendTagSnapshot(filePath: string, record: TagSnapshotRecord): void {
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    appendFileSync(filePath, JSON.stringify(record) + "\n", "utf-8");
  } catch {
    // fail-open
  }
}

interface ParsedSnapshot extends TagSnapshotRecord {
  tsMs: number;
}

function readSnapshots(filePath: string): ParsedSnapshot[] {
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf-8");
  } catch {
    return [];
  }
  const out: ParsedSnapshot[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    try {
      const parsed = JSON.parse(trimmed) as TagSnapshotRecord;
      const tsMs = typeof parsed.ts === "string" ? Date.parse(parsed.ts) : Number.NaN;
      if (!Number.isFinite(tsMs)) continue;
      const keywords = Array.isArray(parsed.keywords) ? parsed.keywords.filter((k) => typeof k === "string" && k !== "") : [];
      out.push({ ts: parsed.ts, block: typeof parsed.block === "string" ? parsed.block : "", keywords, tsMs });
    } catch {
      continue;
    }
  }
  return out;
}

/** 每个块最近一次快照的关键词集合（用于「变了才记」）。 */
export function readLatestKeywordsByBlock(filePath: string): Map<string, string[]> {
  const latest = new Map<string, { tsMs: number; keywords: string[] }>();
  for (const snap of readSnapshots(filePath)) {
    const prev = latest.get(snap.block);
    if (prev === undefined || snap.tsMs >= prev.tsMs) latest.set(snap.block, { tsMs: snap.tsMs, keywords: snap.keywords });
  }
  const out = new Map<string, string[]>();
  for (const [block, v] of latest) out.set(block, v.keywords);
  return out;
}

export interface TagGrowth {
  rows: number;
  blocks: number;
  /** 窗口内最早快照的关键词全集。 */
  firstKeywords: string[];
  /** 窗口内最晚快照的关键词全集。 */
  lastKeywords: string[];
  added: string[];
  removed: string[];
  /** 净增长 = added - removed 的集合差基数（可为负）。 */
  net: number;
}

/** 按窗口算标签净增长（first = 窗口内最早快照，last = 最晚快照）。 */
export function readTagGrowth(filePath: string, sinceMs: number): TagGrowth {
  const snaps = readSnapshots(filePath).filter((s) => s.tsMs >= sinceMs);
  const empty: TagGrowth = { rows: 0, blocks: 0, firstKeywords: [], lastKeywords: [], added: [], removed: [], net: 0 };
  if (snaps.length === 0) return empty;
  snaps.sort((a, b) => a.tsMs - b.tsMs);
  const blocks = new Set<string>();
  const firstAll = new Set<string>();
  const lastAll = new Set<string>();
  // 逐块取「窗口内最早 / 最晚」快照再做集合：否则窗口内一次新增会被当成基线，
  // 净增长恒等于 0（快照文件只追加，全部行都算基线就没增长可言）。
  const earliestByBlock = new Map<string, string[]>();
  const latestByBlock = new Map<string, string[]>();
  for (const s of snaps) {
    blocks.add(s.block);
    if (!earliestByBlock.has(s.block)) earliestByBlock.set(s.block, s.keywords);
    latestByBlock.set(s.block, s.keywords);
  }
  for (const kws of earliestByBlock.values()) for (const k of kws) firstAll.add(k);
  for (const kws of latestByBlock.values()) for (const k of kws) lastAll.add(k);
  const added = [...lastAll].filter((k) => !firstAll.has(k));
  const removed = [...firstAll].filter((k) => !lastAll.has(k));
  return {
    rows: snaps.length,
    blocks: blocks.size,
    firstKeywords: [...firstAll],
    lastKeywords: [...lastAll],
    added,
    removed,
    net: lastAll.size - firstAll.size,
  };
}
