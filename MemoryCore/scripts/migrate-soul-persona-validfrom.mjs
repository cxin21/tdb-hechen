#!/usr/bin/env node
/**
 * 回填 soul_persona.valid_from（A3r4 第③条 / 2026-11-23）。
 *
 * 背景：事件史长出的人格条目（meta_json.$.source = "episode-history"）在 2026-11-23 之前的
 * 写入路径里没有把证据时刻传进 makePersonaItem，于是 valid_from 被默认成本轮 tick 的 now，
 * 与 created_at 逐字相等。MemoryCore/src/core/store/sqlite.ts 的 upsert 用
 * valid_from = COALESCE(soul_persona.valid_from, excluded.valid_from) —— 只保证「不推后」，
 * 老行永远不会被新写入修正。存量不回填就永远是脏的，所以单列一步、可预期、可审计。
 *
 *   node scripts/migrate-soul-persona-validfrom.mjs --db <vectors.db>            # 只读演练
 *   node scripts/migrate-soul-persona-validfrom.mjs --db <vectors.db> --apply    # 真写
 *
 * 口径：
 *   - 只碰 meta_json.$.source = 'episode-history' 的行（其它层别的路径没有这个缺陷）。
 *   - 证据集合 = source_event_ids_json 里的字符串 + evidence_json 里的 episodeId/id/recordId。
 *   - 新 valid_from = 这些 episode 在 soul_episodes 里的最早 at（同租户匹配）。
 *   - 只有当新值严格早于现值才改；一条都解析不出时跳过并计数，绝不猜。
 *   - 不改 created_at：created_at 是「这一轮 tick 什么时候写下的」，本来就该与 valid_from 不等，
 *     改它等于篡改账本时间线。
 *   - valid_to 若非空且早于新 valid_from，夹到新 valid_from（不倒挂，与新写入侧 CASE WHEN 同口径）。
 *
 * 输出：可回填条数、跳过条数、前 5 条样例（item_id / old / new）。退出码 0=完成，1=参数/IO 错。
 */
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const dbPath = argValue("--db");
const apply = process.argv.includes("--apply");
if (!dbPath || !fs.existsSync(dbPath)) {
  console.error("usage: node scripts/migrate-soul-persona-validfrom.mjs --db <vectors.db> [--apply]");
  process.exit(1);
}

const db = new DatabaseSync(dbPath);
if (!apply) console.log("[dry-run] 未加 --apply，只读演练，不写库。");

const table = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='soul_persona'").get();
if (!table) {
  console.log("soul_persona 不存在：这个库还没启用人格层，无需回填。");
  process.exit(0);
}

function parseJsonArray(raw) {
  if (typeof raw !== "string" || raw.trim() === "") return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** 一条 persona 行的证据 episode id 集合（去重，空串丢弃）。 */
function episodeIdsOf(row) {
  const ids = new Set();
  for (const item of parseJsonArray(row.source_event_ids_json)) {
    if (typeof item === "string" && item.trim() !== "") ids.add(item.trim());
  }
  for (const item of parseJsonArray(row.evidence_json)) {
    const id = typeof item === "string"
      ? item
      : item && typeof item === "object"
        ? (item.episodeId ?? item.id ?? item.recordId)
        : undefined;
    if (typeof id === "string" && id.trim() !== "") ids.add(id.trim());
  }
  return [...ids];
}

const rows = db
  .prepare(
    `SELECT item_id, team_id, user_id, agent_id, evidence_json, source_event_ids_json,
            valid_from, valid_to, created_at
       FROM soul_persona
      WHERE json_extract(meta_json, '$.source') = 'episode-history'`,
  )
  .all();

const episodeAt = db.prepare(
  "SELECT at FROM soul_episodes WHERE episode_id = ? AND team_id = ? AND user_id = ? AND agent_id = ?",
);

const plan = [];
const unresolved = [];
for (const row of rows) {
  const ids = episodeIdsOf(row);
  let earliest = null;
  for (const id of ids) {
    const hit = episodeAt.get(id, row.team_id, row.user_id, row.agent_id);
    const at = hit && typeof hit.at === "string" ? hit.at : "";
    if (at !== "" && (earliest === null || at < earliest)) earliest = at;
  }
  if (earliest === null) {
    unresolved.push(row.item_id);
    continue;
  }
  const current = typeof row.valid_from === "string" ? row.valid_from : "";
  if (current !== "" && earliest >= current) continue;
  plan.push({ row, next: earliest });
}

console.log(`episode-history 行 ${rows.length} 条：可回填 ${plan.length} 条，解析不出证据时刻 ${unresolved.length} 条（跳过，不猜）。`);
for (const item of plan.slice(0, 5)) {
  console.log(`  ${item.row.item_id}  old=${item.row.valid_from}  new=${item.next}  created_at=${item.row.created_at}`);
}
if (unresolved.length > 0) {
  console.log(`  解析不出证据的前 5 条：${unresolved.slice(0, 5).join(", ")}`);
}

if (!apply) {
  console.log("演练结束。要真写请加 --apply。");
  process.exit(0);
}

const update = db.prepare(
  `UPDATE soul_persona
      SET valid_from = ?,
          valid_to = CASE WHEN valid_to IS NOT NULL AND valid_to <> '' AND valid_to < ? THEN ? ELSE valid_to END
    WHERE item_id = ? AND team_id = ? AND user_id = ? AND agent_id = ?
      AND (valid_from IS NULL OR valid_from = '' OR valid_from > ?)`,
);

let changed = 0;
db.exec("BEGIN");
try {
  for (const item of plan) {
    const res = update.run(
      item.next,
      item.next,
      item.next,
      item.row.item_id,
      item.row.team_id,
      item.row.user_id,
      item.row.agent_id,
      item.next,
    );
    changed += Number(res.changes ?? 0);
  }
  db.exec("COMMIT");
} catch (err) {
  db.exec("ROLLBACK");
  console.error(`回填失败，已回滚：${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
console.log(`已回填 ${changed} 行。`);
