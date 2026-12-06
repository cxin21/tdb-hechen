/**
 * 场景块压缩账本（append-only JSONL，不落库、不动 schema）。
 *
 * 背景：L2 结构化块有 maxBlockBytes 硬上限（缺省 4096），超限时
 * `compactStructuredBlock` 会先删低 heat 主张、再从最旧事件丢、最后截摘要。
 * 这些丢弃曾经**完全静默**——日志只说 rewritten/failed，没有一条账能回答
 * 「哪个块、什么时候、丢了哪些主张/事件」。本账本把每次丢弃固化下来。
 *
 * 设计取舍：
 *  - 只追加、只读窗口，不做聚合（聚合交给读取方/报告脚本）；
 *  - 写失败一律吞掉（fail-open）：留证不能反噬抽取主流程；
 *  - 行里带 droppedClaimTexts/droppedEventLines 原文，便于事后回放判读。
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

export interface SceneCompactionRecord {
  ts: string;
  block: string;
  maxBlockBytes: number;
  droppedClaims: number;
  droppedEvents: number;
  droppedClaimTexts?: string[];
  droppedEventLines?: string[];
}

export function appendSceneCompaction(filePath: string, record: SceneCompactionRecord): void {
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    appendFileSync(filePath, JSON.stringify(record) + "\n", "utf-8");
  } catch {
    // fail-open：账本不可写不影响抽取。
  }
}

export interface SceneCompactionLedger {
  rows: number;
  droppedClaims: number;
  droppedEvents: number;
  blocks: Map<string, { rows: number; droppedClaims: number; droppedEvents: number }>;
}

/** 读窗口内的丢弃账本（sinceMs 含边界；坏行/坏时间戳跳过）。 */
export function readSceneCompactionLedger(filePath: string, sinceMs: number): SceneCompactionLedger {
  const ledger: SceneCompactionLedger = { rows: 0, droppedClaims: 0, droppedEvents: 0, blocks: new Map() };
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf-8");
  } catch {
    return ledger;
  }
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    let parsed: SceneCompactionRecord;
    try {
      parsed = JSON.parse(trimmed) as SceneCompactionRecord;
    } catch {
      continue;
    }
    const tsMs = typeof parsed.ts === "string" ? Date.parse(parsed.ts) : Number.NaN;
    if (!Number.isFinite(tsMs) || tsMs < sinceMs) continue;
    const claims = Number.isFinite(parsed.droppedClaims) ? parsed.droppedClaims : 0;
    const events = Number.isFinite(parsed.droppedEvents) ? parsed.droppedEvents : 0;
    ledger.rows += 1;
    ledger.droppedClaims += claims;
    ledger.droppedEvents += events;
    const block = typeof parsed.block === "string" && parsed.block !== "" ? parsed.block : "(unknown)";
    const agg = ledger.blocks.get(block) ?? { rows: 0, droppedClaims: 0, droppedEvents: 0 };
    agg.rows += 1;
    agg.droppedClaims += claims;
    agg.droppedEvents += events;
    ledger.blocks.set(block, agg);
  }
  return ledger;
}
