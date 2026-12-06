/**
 * A3 复投缺陷 (b)：`GET /v3/soul/scene-ledger` —— L2 场景块「丢了什么、标签长了什么」的只读读面。
 *
 * 为什么需要：L2 结构化块有 `persona.l2Form.maxBlockBytes` 硬上限（生产 4096），超限时
 * `compactStructuredBlock` 会先删低 heat 主张、再从最旧事件丢、最后截摘要。这条丢弃路径
 * 原本**完全静默**，后来补了两本 append-only 账（`scene-compaction.jsonl` 与
 * `scene-tag-ledger.jsonl`，见 scene-compaction-ledger.ts / scene-tag-ledger.ts 文件头），
 * 但**只有写者没有读面**：`readSceneCompactionLedger` / `readTagGrowth` 全仓仅被
 * __tests__ 引用，面板、运维、判据审查都看不到，于是「丢了 28 条主张」只能靠人肉翻 337KB
 * 的 JSONL。本端点把两本账按窗口聚合成一个读面。
 *
 * 合同（纯读，零写入）：
 *   - 200 `{ code: 0, data: { compaction, tags, scope, window } }`。
 *   - `compaction`：`{ rows, droppedClaims, droppedEvents, blocks: [{ block, rows, droppedClaims, droppedEvents }] }`
 *     （blocks 按 droppedClaims 降序，便于一眼看出哪块在丢）。
 *   - `tags`：`{ rows, blocks, added, removed, net, firstKeywords, lastKeywords }`（净增长口径与
 *     readTagGrowth 一致：逐块取窗口内最早/最晚快照再算集合差）。
 *   - 账本文件不存在 → 全零但不是错误（`present:false`）；**绝不用 0 冒充「没有丢」**——
 *     所以两个子对象都带 `present`，调用方要区分「没丢」与「没账本」。
 *   - 参数：`team` 可选（缺省 default，与 soul 其它读面一致）；`user`/`agent` 同；
 *     `hours` 缺省 24，必须 1..8760（非法 → 400 bad_hours）。
 *   - 账本目录按 profile scope 解析（`<dataDir>/profiles/<encodeURIComponent(team:..|user:..|agent:..)>/logs`），
 *     与 L2 写者的 groupDataDir 同源——不按 scope 找就会读成「文件不存在」。
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ServerResponse } from "node:http";
import type { URL } from "node:url";
import { DEFAULT_PROFILE_SCOPE, buildProfileIsolationScope } from "../core/profile/profile-sync.js";
import { readSceneCompactionLedger } from "../core/scene/scene-compaction-ledger.js";
import { readTagGrowth } from "../core/scene/scene-tag-ledger.js";

export const SOUL_SCENE_LEDGER_PATH = "/v3/soul/scene-ledger";

const HOURS_DEFAULT = 24;
const HOURS_MAX = 8760;

export interface SoulSceneLedgerRouteDeps {
  /** `config.data.baseDir`；账本在 `<baseDir>/profiles/<encoded scope>/logs/` 下。 */
  dataDir: string;
  /** 「现在」的来源（测试可注入；缺省取系统时间）。 */
  now?: () => number;
  logger?: { warn?: (msg: string) => void };
}

interface Tenant {
  teamId: string;
  userId: string;
  agentId: string;
}

function tenantOf(url: URL): Tenant {
  const pick = (k: string): string => {
    const v = url.searchParams.get(k);
    return v && v.trim() !== "" ? v.trim() : "default";
  };
  return { teamId: pick("team"), userId: pick("user"), agentId: pick("agent") };
}

/** 与 L2 写者同源的 profile 目录解析（scope 恒为三元组；DEFAULT_PROFILE_SCOPE 走根目录）。 */
export function sceneLedgerDirOf(dataDir: string, tenant: Tenant): string {
  const scope = buildProfileIsolationScope(tenant);
  const base = scope === DEFAULT_PROFILE_SCOPE ? dataDir : join(dataDir, "profiles", encodeURIComponent(scope));
  return join(base, "logs");
}

export interface SoulSceneLedgerCompactionView {
  present: boolean;
  rows: number;
  droppedClaims: number;
  droppedEvents: number;
  blocks: Array<{ block: string; rows: number; droppedClaims: number; droppedEvents: number }>;
}

export interface SoulSceneLedgerTagView {
  present: boolean;
  rows: number;
  blocks: number;
  net: number;
  added: string[];
  removed: string[];
  firstKeywords: string[];
  lastKeywords: string[];
}

export interface SoulSceneLedgerView {
  scope: string;
  window: { hours: number; since: string };
  compaction: SoulSceneLedgerCompactionView;
  tags: SoulSceneLedgerTagView;
}

export async function handleSoulSceneLedgerRoute(
  url: URL,
  method: string,
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void,
  res: ServerResponse,
  deps: SoulSceneLedgerRouteDeps,
): Promise<boolean> {
  if (method !== "GET" || url.pathname !== SOUL_SCENE_LEDGER_PATH) return false;

  const rawHours = url.searchParams.get("hours");
  let hours = HOURS_DEFAULT;
  if (rawHours !== null && rawHours.trim() !== "") {
    const parsed = Number(rawHours);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > HOURS_MAX) {
      sendJson(res, 400, { code: 400, message: "bad_hours" });
      return true;
    }
    hours = Math.floor(parsed);
  }

  const tenant = tenantOf(url);
  const nowMs = deps.now ? deps.now() : Date.now();
  const sinceMs = nowMs - hours * 3_600_000;
  const dir = sceneLedgerDirOf(deps.dataDir, tenant);
  const compactionPath = join(dir, "scene-compaction.jsonl");
  const tagPath = join(dir, "scene-tag-ledger.jsonl");

  try {
    const comp = readSceneCompactionLedger(compactionPath, sinceMs);
    const tag = readTagGrowth(tagPath, sinceMs);
    const blocks = [...comp.blocks.entries()]
      .map(([block, agg]) => ({
        block,
        rows: agg.rows,
        droppedClaims: agg.droppedClaims,
        droppedEvents: agg.droppedEvents,
      }))
      // 先按丢弃主张数、再按事件数降序：一眼看到「哪块在丢」。
      .sort((a, b) => b.droppedClaims - a.droppedClaims || b.droppedEvents - a.droppedEvents || a.block.localeCompare(b.block));

    const data: SoulSceneLedgerView = {
      scope: buildProfileIsolationScope(tenant),
      window: { hours, since: new Date(sinceMs).toISOString() },
      compaction: {
        present: existsSync(compactionPath),
        rows: comp.rows,
        droppedClaims: comp.droppedClaims,
        droppedEvents: comp.droppedEvents,
        blocks,
      },
      tags: {
        present: existsSync(tagPath),
        rows: tag.rows,
        blocks: tag.blocks,
        net: tag.net,
        added: tag.added,
        removed: tag.removed,
        firstKeywords: tag.firstKeywords,
        lastKeywords: tag.lastKeywords,
      },
    };
    sendJson(res, 200, { code: 0, data });
    return true;
  } catch (err) {
    deps.logger?.warn?.(
      `[soul-scene-ledger-endpoint] read failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    sendJson(res, 503, { code: 503, message: "soul_scene_ledger_failed" });
    return true;
  }
}
