/**
 * P2 她自己的生活（soul_agent_life）的读写收口。
 *
 * 与 soul-value-store / soul-mood-store 同一取舍：纯函数文件，入参出参一律用
 * soul-event-types.ts 的 Row/InsertOf，不定义第二份字段表，租户只从参数来。
 *
 * 三条硬约定：
 *  - 只收 active 行的读面按 field 排序输出：卡面三个模板位（喜欢/受不了/平常）
 *    要的是稳定顺序，否则同一批数据每轮印出来的次序不同，快照 hash 会抖。
 *  - 同一句话同 field 幂等：life_id 由 (field + 规范化语句) 派生，
 *    同一 tick 重放或下一 tick 又看到同一句，不新建第二行。
 *  - 退休不删行（status='retired'）：口味变了也是她的经历，账本要能回看。
 */

import { createHash } from "node:crypto";

import type { DatabaseSync } from "node:sqlite";

import type {
  SoulAgentLifeField,
  SoulAgentLifeInsert,
  SoulAgentLifeRow,
  SoulAgentLifeStatus,
} from "./soul-event-types.js";
import type { CoreTenant } from "./types.js";
import { normalizeCoreTenant } from "./types.js";

/** 读面默认上限：三栏各留几条上下文就够，200 足够面板与卡面。 */
export const SOUL_AGENT_LIFE_LIST_DEFAULT_LIMIT = 200;

function clamp01(n: unknown, fallback = 0): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function parseEventIds(json: unknown): string[] {
  if (typeof json !== "string" || json.trim() === "") return [];
  try {
    const arr = JSON.parse(json) as unknown;
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** 规范化：判定「是不是同一句」时抹掉空白与包裹标点。 */
function squash(text: string): string {
  return String(text ?? "").replace(/[\s「」『』“”‘’"'…·,，。；;:：!！?？、]/g, "");
}

/**
 * 生活事实 → 稳定 id。
 *
 * 带 field 进哈希：同一句话在「喜欢」和「平常」两栏是两件事
 * （「我平常就爱吃白米饭」既可进 likes 也可进 routine），不能互相当成重复。
 */
export function soulAgentLifeIdFor(field: SoulAgentLifeField, statement: string): string {
  const key = field + "\u0001" + squash(statement);
  return "life-" + createHash("sha256").update(key).digest("hex").slice(0, 16);
}

export function mapSoulAgentLifeRow(row: Record<string, unknown>): SoulAgentLifeRow {
  return {
    life_id: String(row.life_id ?? ""),
    team_id: String(row.team_id ?? "default"),
    user_id: String(row.user_id ?? "default"),
    agent_id: String(row.agent_id ?? "default"),
    field: String(row.field ?? "routine") as SoulAgentLifeField,
    statement: String(row.statement ?? ""),
    confidence: clamp01(row.confidence, 0.5),
    evidence_event_ids_json: String(row.evidence_event_ids_json ?? "[]"),
    status: String(row.status ?? "active") as SoulAgentLifeStatus,
    created_at: String(row.created_at ?? ""),
    updated_at: String(row.updated_at ?? ""),
  };
}

/**
 * 写一条生活事实（按 life_id upsert）。
 * created_at 只在新行上生效：同一句话被重新观察到时改的是 confidence / 证据 / updated_at，
 * 不刷新「第一次说到它」的时刻。
 */
export function upsertSoulAgentLife(
  db: DatabaseSync,
  tenant: CoreTenant | undefined,
  insert: SoulAgentLifeInsert,
): SoulAgentLifeRow {
  const t = normalizeCoreTenant(tenant);
  const row: SoulAgentLifeRow = {
    life_id: insert.life_id,
    team_id: t.teamId,
    user_id: t.userId,
    agent_id: t.agentId,
    field: insert.field,
    statement: String(insert.statement ?? ""),
    confidence: clamp01(insert.confidence, 0.5),
    evidence_event_ids_json: JSON.stringify(parseEventIds(insert.evidence_event_ids_json)),
    status: (insert.status ?? "active") as SoulAgentLifeStatus,
    created_at: insert.created_at ?? new Date().toISOString(),
    updated_at: insert.updated_at ?? insert.created_at ?? new Date().toISOString(),
  };
  db.prepare(
    `INSERT INTO soul_agent_life
       (life_id, team_id, user_id, agent_id, field, statement, confidence, evidence_event_ids_json, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(life_id) DO UPDATE SET
       statement = excluded.statement,
       confidence = excluded.confidence,
       evidence_event_ids_json = excluded.evidence_event_ids_json,
       status = excluded.status,
       updated_at = excluded.updated_at`,
  ).run(
    row.life_id,
    row.team_id,
    row.user_id,
    row.agent_id,
    row.field,
    row.statement,
    row.confidence,
    row.evidence_event_ids_json,
    row.status,
    row.created_at,
    row.updated_at,
  );
  // 回读而不是回传内存对象：created_at 在冲突分支不更新，
  // 直接返回入参会让调用方以为「诞生时刻」被刷新（读到的事实必须是库里的事实）。
  const stored = db
    .prepare(
      "SELECT * FROM soul_agent_life WHERE life_id = ? AND team_id = ? AND user_id = ? AND agent_id = ?",
    )
    .get(row.life_id, t.teamId, t.userId, t.agentId) as unknown as Record<string, unknown> | undefined;
  return stored ? mapSoulAgentLifeRow(stored) : row;
}

/** 退休一条生活事实：只改 status 与 updated_at（行不删）。 */
export function retireSoulAgentLife(
  db: DatabaseSync,
  tenant: CoreTenant | undefined,
  lifeId: string,
  at?: string,
): boolean {
  const t = normalizeCoreTenant(tenant);
  const res = db
    .prepare(
      "UPDATE soul_agent_life SET status = 'retired', updated_at = ? WHERE life_id = ? AND team_id = ? AND user_id = ? AND agent_id = ?",
    )
    .run(at ?? new Date().toISOString(), lifeId, t.teamId, t.userId, t.agentId);
  return Number(res.changes ?? 0) > 0;
}

/**
 * 读生活事实。
 *
 * 排序用 field 的固定序（likes → dislikes → routine → doings）而不是时间：
 * 卡面四个模板位按「喜欢/受不了/平常/这两天」印，读侧不排序会让同一批数据每轮不同序，
 * 快照 hash 跟着抖。同 field 内再按 confidence 高→低、created_at 早→晚。
 * P6（2026-11-25）：doings 必须显式占 3 号位——落进 ELSE 会和 routine 同档，
 * 于是「这两天在弄什么」与「我平常」混序，卡面模板位对不上。
 */
export function listSoulAgentLife(
  db: DatabaseSync,
  tenant: CoreTenant | undefined,
  opts?: { status?: SoulAgentLifeStatus; field?: SoulAgentLifeField; limit?: number },
): SoulAgentLifeRow[] {
  const t = normalizeCoreTenant(tenant);
  const limit = Math.max(1, Math.min(2000, Math.floor(opts?.limit ?? SOUL_AGENT_LIFE_LIST_DEFAULT_LIMIT)));
  const where = ["team_id = ?", "user_id = ?", "agent_id = ?"];
  const args: Array<string | number> = [t.teamId, t.userId, t.agentId];
  if (opts?.status) {
    where.push("status = ?");
    args.push(opts.status);
  }
  if (opts?.field) {
    where.push("field = ?");
    args.push(opts.field);
  }
  args.push(limit);
  const rows = db
    .prepare(
      `SELECT * FROM soul_agent_life WHERE ${where.join(" AND ")}
       -- 2026-11-27（用户 m01467）：次级键原为 created_at ASC，同一批写入的行 created_at 相同，
       -- 置信度打平时排序就退化成「取最旧那条」。这里只把次级键换成更新时间倒序：同一件事的
       -- 新说法排在旧说法前面。
       -- 注意：主排序键仍是 confidence DESC，所以置信度更高的旧说法依旧排在前面——「现在在做
       -- 什么」不能靠这层纠，生产实测那天取的正是置信度 0.6 的两天前那条（另两条 0.5）。
       -- 读侧要「最新」的调用方（turn-state 的 doesChunk）自己按 updated_at 取值，并开足够的窗口。
       ORDER BY CASE field WHEN 'likes' THEN 0 WHEN 'dislikes' THEN 1 WHEN 'routine' THEN 2 WHEN 'doings' THEN 3 ELSE 4 END ASC,
                confidence DESC, updated_at DESC, created_at DESC, life_id ASC
       LIMIT ?`,
    )
    .all(...(args as Array<string | number>)) as unknown as Array<Record<string, unknown>>;
  return rows.map(mapSoulAgentLifeRow);
}
