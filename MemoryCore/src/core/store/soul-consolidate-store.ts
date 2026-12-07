/**
 * 叙事巩固（ADR-0039）的读写收口：soul_consolidate_run + soul_self_model_proposal，
 * 以及巩固通道唯一需要的窄读面 readSoulEpisodeIdsByIds。
 *
 * 与 soul-narrative-store.ts / soul-goal-store.ts 同一取舍：纯函数文件，入参出参一律用
 * soul-event-types.ts 的 Row，不定义第二份字段表，租户只从参数来。
 *
 * 三条硬约定：
 *  - 幂等靠两张表：soul_consolidate_run 的唯一键（同租户同 key 只记一次）与 soul_narrative 的
 *    部分唯一索引（同一批证据只留一条重述章）。写入侧先查 run 表短路，再靠索引兜底。
 *  - 证据校验只用 IN 精确查（readSoulEpisodeIdsByIds）。拿「窗口内 episode 集合」去比会把窗口外的
 *    合法证据判成不存在——历史证据窗口与 episode 保留期的边界本来就不重合。
 *  - 提案不删行：pending → promoted / expired 都是状态迁移，读面靠 status 过滤。
 */

import type { DatabaseSync } from "node:sqlite";

import { createHash } from "node:crypto";

import type {
  SoulConsolidateRunInsert,
  SoulConsolidateRunRow,
  SoulSelfModelProposalInsert,
  SoulSelfModelProposalRow,
  SoulSelfModelProposalStatus,
} from "./soul-event-types.js";
import type { CoreTenant } from "./types.js";
import { normalizeCoreTenant } from "./types.js";

/** IN (...) 的占位符分块：SQLite 的变量上限是 999（老库更小），400 留够余量。 */
const IN_CHUNK = 400;

function textOf(v: unknown): string {
  return v === null || v === undefined ? "" : String(v);
}

function nullableText(v: unknown): string | null {
  return v === null || v === undefined ? null : String(v);
}

/**
 * 精确校验「这些 episode 真的存在」（IN 查询，按租户）。
 *
 * 不用 listSoulEpisodes 的窗口集合：那个集合只覆盖读的时候还在保留期内的行，窗口外的合法证据
 * 会被判成不存在，于是「证据 >= 2」这条门槛随机把正常巩固挡在门外。
 */
export function readSoulEpisodeIdsByIds(
  db: DatabaseSync,
  tenant: CoreTenant | undefined,
  ids: readonly string[],
): Set<string> {
  const t = normalizeCoreTenant(tenant);
  const unique = Array.from(new Set((ids ?? []).filter((id) => typeof id === "string" && id !== "")));
  const found = new Set<string>();
  for (let i = 0; i < unique.length; i += IN_CHUNK) {
    const chunk = unique.slice(i, i + IN_CHUNK);
    const sql =
      "SELECT episode_id FROM soul_episodes WHERE team_id = ? AND user_id = ? AND agent_id = ? " +
      "AND episode_id IN (" + chunk.map(() => "?").join(", ") + ")";
    const rows = db.prepare(sql).all(t.teamId, t.userId, t.agentId, ...chunk) as Array<Record<string, unknown>>;
    for (const row of rows) found.add(String(row.episode_id ?? ""));
  }
  return found;
}

export function mapSoulConsolidateRunRow(row: Record<string, unknown>): SoulConsolidateRunRow {
  const outcome = textOf(row.outcome);
  return {
    id: textOf(row.id),
    team_id: textOf(row.team_id) || "default",
    user_id: textOf(row.user_id) || "default",
    agent_id: textOf(row.agent_id) || "default",
    consolidate_key: textOf(row.consolidate_key),
    target_chapter_id: textOf(row.target_chapter_id),
    window_start: textOf(row.window_start),
    window_end: textOf(row.window_end),
    evidence_hash: textOf(row.evidence_hash),
    evidence_ids_json: textOf(row.evidence_ids_json) || "[]",
    // 只认三个合法值：旧行/手改行写了别的，读面按 rejected 处理（不是 created——不能凭空多一条重述）。
    outcome: (outcome === "created" || outcome === "duplicate" ? outcome : "rejected") as SoulConsolidateRunRow["outcome"],
    chapter_id: nullableText(row.chapter_id),
    at: textOf(row.at),
  };
}

/** 按幂等键查上一次运行（第一道闸：短路）。 */
export function getSoulConsolidateRun(
  db: DatabaseSync,
  tenant: CoreTenant | undefined,
  consolidateKey: string,
): SoulConsolidateRunRow | null {
  const t = normalizeCoreTenant(tenant);
  const row = db
    .prepare(
      "SELECT * FROM soul_consolidate_run WHERE team_id = ? AND user_id = ? AND agent_id = ? AND consolidate_key = ? LIMIT 1",
    )
    .get(t.teamId, t.userId, t.agentId, String(consolidateKey ?? "")) as Record<string, unknown> | undefined;
  return row ? mapSoulConsolidateRunRow(row) : null;
}

/**
 * 这一章上一次被尝试巩固是什么时候（冷却判据：MAX(at)，成功与被拒都算）。
 *
 * 只算 outcome=created 会让「模型这轮交不出合格重述」变成每 tick 重烧一次调用；
 * 冷却的语义是「别在同一个窗口反复问」，不是「别重复写章」——后者由唯一键兜。
 */
export function latestSoulConsolidateRunAt(
  db: DatabaseSync,
  tenant: CoreTenant | undefined,
  targetChapterId: string,
): string | null {
  const t = normalizeCoreTenant(tenant);
  const row = db
    .prepare(
      "SELECT MAX(at) AS at FROM soul_consolidate_run WHERE team_id = ? AND user_id = ? AND agent_id = ? " +
        "AND target_chapter_id = ?",
    )
    .get(t.teamId, t.userId, t.agentId, String(targetChapterId ?? "")) as Record<string, unknown> | undefined;
  return nullableText(row?.at);
}

/**
 * 记一次运行。INSERT OR IGNORE + 唯一索引：并发两轮里只有一轮 inserted=true，另一轮拿到 false
 * 就是 duplicate——这就是第二道闸，不靠读后写的时间差。
 */
export function insertSoulConsolidateRun(
  db: DatabaseSync,
  tenant: CoreTenant | undefined,
  input: SoulConsolidateRunInsert,
): { inserted: boolean; row: SoulConsolidateRunRow } {
  const t = normalizeCoreTenant(tenant);
  const key = String(input.consolidate_key ?? "");
  const id =
    input.id && input.id !== ""
      ? String(input.id)
      : "consrun-" + createHash("sha1").update([t.teamId, t.userId, t.agentId, key].join("|")).digest("hex").slice(0, 16);
  const info = db
    .prepare(
      "INSERT OR IGNORE INTO soul_consolidate_run (id, team_id, user_id, agent_id, consolidate_key, " +
        "target_chapter_id, window_start, window_end, evidence_hash, evidence_ids_json, outcome, chapter_id, at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      id,
      t.teamId,
      t.userId,
      t.agentId,
      key,
      String(input.target_chapter_id ?? ""),
      String(input.window_start ?? ""),
      String(input.window_end ?? ""),
      String(input.evidence_hash ?? ""),
      String(input.evidence_ids_json ?? "[]"),
      String(input.outcome ?? "rejected"),
      input.chapter_id ?? null,
      String(input.at ?? ""),
    );
  const inserted = Number(info.changes ?? 0) > 0;
  const stored =
    (inserted ? null : getSoulConsolidateRun(db, tenant, key)) ??
    mapSoulConsolidateRunRow({
      id,
      team_id: t.teamId,
      user_id: t.userId,
      agent_id: t.agentId,
      consolidate_key: key,
      target_chapter_id: input.target_chapter_id,
      window_start: input.window_start,
      window_end: input.window_end,
      evidence_hash: input.evidence_hash,
      evidence_ids_json: input.evidence_ids_json,
      outcome: input.outcome,
      chapter_id: input.chapter_id ?? null,
      at: input.at,
    });
  return { inserted, row: stored };
}

export function mapSoulSelfModelProposalRow(row: Record<string, unknown>): SoulSelfModelProposalRow {
  const kind = textOf(row.kind);
  const status = textOf(row.status);
  return {
    id: textOf(row.id),
    team_id: textOf(row.team_id) || "default",
    user_id: textOf(row.user_id) || "default",
    agent_id: textOf(row.agent_id) || "default",
    // 只收两种 kind：表 CHECK 也这么定。旧行/手改行写了别的，读面按 boundary 处理
    // （边界比偏好更保守：进 soul_self_model 时宁可多一条「不要做」）。
    kind: (kind === "preference" ? "preference" : "boundary") as SoulSelfModelProposalRow["kind"],
    statement: textOf(row.statement),
    status: (
      status === "promoted" || status === "rejected" || status === "expired" ? status : "pending"
    ) as SoulSelfModelProposalStatus,
    confirmations: Math.max(0, Math.trunc(Number(row.confirmations ?? 0))),
    distinct_days: Math.max(0, Math.trunc(Number(row.distinct_days ?? 0))),
    evidence_event_ids_json: textOf(row.evidence_event_ids_json) || "[]",
    evidence_days_json: textOf(row.evidence_days_json) || "[]",
    source_chapter_id: nullableText(row.source_chapter_id),
    consolidate_key: nullableText(row.consolidate_key),
    created_at: textOf(row.created_at),
    updated_at: textOf(row.updated_at),
    decided_at: nullableText(row.decided_at),
  };
}

export function listSoulSelfModelProposals(
  db: DatabaseSync,
  tenant: CoreTenant | undefined,
  filter: { status?: SoulSelfModelProposalStatus; limit?: number } = {},
): SoulSelfModelProposalRow[] {
  const t = normalizeCoreTenant(tenant);
  const limit = Math.max(1, Math.min(500, Math.trunc(filter.limit ?? 200)));
  const rows = (
    filter.status
      ? db
          .prepare(
            "SELECT * FROM soul_self_model_proposal WHERE team_id = ? AND user_id = ? AND agent_id = ? " +
              "AND status = ? ORDER BY created_at DESC, id DESC LIMIT ?",
          )
          .all(t.teamId, t.userId, t.agentId, filter.status, limit)
      : db
          .prepare(
            "SELECT * FROM soul_self_model_proposal WHERE team_id = ? AND user_id = ? AND agent_id = ? " +
              "ORDER BY created_at DESC, id DESC LIMIT ?",
          )
          .all(t.teamId, t.userId, t.agentId, limit)
  ) as Array<Record<string, unknown>>;
  return rows.map(mapSoulSelfModelProposalRow);
}

/**
 * 写一条提案。同一 (kind, statement) 已有 pending 行时不再新建：确认次数由
 * bumpSoulSelfModelProposalConfirmations 累加——「同一件事被确认」不该变成几行重复提案。
 */
export function insertSoulSelfModelProposal(
  db: DatabaseSync,
  tenant: CoreTenant | undefined,
  input: SoulSelfModelProposalInsert,
): { inserted: boolean; row: SoulSelfModelProposalRow } {
  const t = normalizeCoreTenant(tenant);
  const statement = String(input.statement ?? "").trim();
  const key = createHash("sha1")
    .update([t.teamId, t.userId, t.agentId, String(input.kind ?? ""), statement].join("|"))
    .digest("hex")
    .slice(0, 16);
  const id = input.id && input.id !== "" ? String(input.id) : "smprop-" + key;
  const now = String(input.created_at ?? new Date().toISOString());
  const info = db
    .prepare(
      "INSERT OR IGNORE INTO soul_self_model_proposal (id, team_id, user_id, agent_id, kind, statement, status, " +
        "confirmations, distinct_days, evidence_event_ids_json, evidence_days_json, source_chapter_id, " +
        "consolidate_key, created_at, updated_at, decided_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      id,
      t.teamId,
      t.userId,
      t.agentId,
      String(input.kind ?? "boundary"),
      statement,
      String(input.status ?? "pending"),
      Math.max(0, Math.trunc(Number(input.confirmations ?? 0))),
      Math.max(0, Math.trunc(Number(input.distinct_days ?? 0))),
      String(input.evidence_event_ids_json ?? "[]"),
      String(input.evidence_days_json ?? "[]"),
      input.source_chapter_id ?? null,
      input.consolidate_key ?? null,
      now,
      String(input.updated_at ?? now),
      input.decided_at ?? null,
    );
  const inserted = Number(info.changes ?? 0) > 0;
  if (inserted) {
    const row = db
      .prepare("SELECT * FROM soul_self_model_proposal WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return { inserted, row: mapSoulSelfModelProposalRow(row ?? { id }) };
  }
  const existing = db
    .prepare(
      "SELECT * FROM soul_self_model_proposal WHERE team_id = ? AND user_id = ? AND agent_id = ? " +
        "AND kind = ? AND statement = ? LIMIT 1",
    )
    .get(t.teamId, t.userId, t.agentId, String(input.kind ?? "boundary"), statement) as Record<string, unknown> | undefined;
  return { inserted: false, row: mapSoulSelfModelProposalRow(existing ?? { id }) };
}

/**
 * 累加确认：confirmations + 新的独立日数。
 *
 * distinct_days 由调用方算出「合并后的独立日数」（证据日集合的势），这里只落值——
 * 累加天数会把同一天说两遍算成两天，那就等于把「重复」当「独立确认」。
 */
export function bumpSoulSelfModelProposal(
  db: DatabaseSync,
  tenant: CoreTenant | undefined,
  id: string,
  patch: { confirmations: number; distinct_days: number; evidence_event_ids_json: string; evidence_days_json: string },
  now: string,
): boolean {
  const t = normalizeCoreTenant(tenant);
  const info = db
    .prepare(
      "UPDATE soul_self_model_proposal SET confirmations = ?, distinct_days = ?, evidence_event_ids_json = ?, " +
        "evidence_days_json = ?, updated_at = ? " +
        "WHERE id = ? AND team_id = ? AND user_id = ? AND agent_id = ? AND status = 'pending'",
    )
    .run(
      Math.max(0, Math.trunc(patch.confirmations)),
      Math.max(0, Math.trunc(patch.distinct_days)),
      patch.evidence_event_ids_json,
      patch.evidence_days_json,
      now,
      String(id ?? ""),
      t.teamId,
      t.userId,
      t.agentId,
    );
  return Number(info.changes ?? 0) > 0;
}

/** 状态迁移（promoted / rejected / expired）。只动 pending 行：已定的结论不重写。 */
export function decideSoulSelfModelProposal(
  db: DatabaseSync,
  tenant: CoreTenant | undefined,
  id: string,
  status: Exclude<SoulSelfModelProposalStatus, "pending">,
  now: string,
): boolean {
  const t = normalizeCoreTenant(tenant);
  const info = db
    .prepare(
      "UPDATE soul_self_model_proposal SET status = ?, decided_at = ?, updated_at = ? " +
        "WHERE id = ? AND team_id = ? AND user_id = ? AND agent_id = ? AND status = 'pending'",
    )
    .run(status, now, now, String(id ?? ""), t.teamId, t.userId, t.agentId);
  return Number(info.changes ?? 0) > 0;
}
