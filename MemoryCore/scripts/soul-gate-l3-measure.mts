#!/usr/bin/env node
/**
 * P5 第三层：no_self_narration / no_restate 的生产实测（只读）
 *
 * 读 D:/TDB/data/vectors.db 的 l0_conversations，取**真实会话**最近 N 条 assistant
 * 回复，以及同一会话里紧挨在它前面那条 user 原话，跑两条新判据，给出命中率。
 *
 * 上线前必须先跑这个：命中率高不等于判据对（可能整批误杀），所以脚本额外按
 * 「命中样本按开头聚类」把命中原文打出来，供人逐条看是不是真过程叙述/真复述。
 *
 * 用法：
 *   npx tsx scripts/soul-gate-l3-measure.mts
 *   npx tsx scripts/soul-gate-l3-measure.mts --limit 300 --agent agt-xxx
 *   npx tsx scripts/soul-gate-l3-measure.mts --show 20
 */
import { DatabaseSync } from "node:sqlite";
import { judgeSelfNarration, judgeRestate, restateOverlap } from "../src/core/soul/value-gate.ts";

const DB = process.env.TDB_VECTORS_DB ?? "D:/TDB/data/vectors.db";
const DEFAULT_AGENT = "agt-8lm0s7twho";

const argv = process.argv.slice(2);
function flag(name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}
const AGENT = flag("--agent") ?? DEFAULT_AGENT;
const LIMIT = Number(flag("--limit") ?? 300);
const SHOW = Number(flag("--show") ?? 10);
const SINCE = flag("--since");

/** 与 soul-l6-freedom.mjs 同一套剔除口径：探针会话不进任何分母。 */
const PROBE = /^(default|session-(burst|real|idem))|idempotency|burst|latency probe|^probe/i;

interface Row {
  session_id: string;
  session_key: string | null;
  role: string;
  message_text: string | null;
  recorded_at: string | number | null;
}

function loadPairs(): { reply: string; prevUser: string | undefined; session: string; at: string }[] {
  const db = new DatabaseSync(DB);
  const sql =
    "SELECT session_id, session_key, role, message_text, recorded_at FROM l0_conversations" +
    " WHERE agent_id = ? AND role IN ('user','assistant')" +
    (SINCE ? " AND recorded_at >= ?" : "") +
    " ORDER BY session_id, recorded_at";
  const rows = (SINCE ? db.prepare(sql).all(AGENT, SINCE) : db.prepare(sql).all(AGENT)) as unknown as Row[];
  db.close();

  const bySession = new Map<string, Row[]>();
  for (const row of rows) {
    if (!row.session_id || PROBE.test(row.session_id)) continue;
    const list = bySession.get(row.session_id) ?? [];
    list.push(row);
    bySession.set(row.session_id, list);
  }

  const pairs: { reply: string; prevUser: string | undefined; session: string; at: string }[] = [];
  for (const [session, list] of bySession) {
    for (let i = 0; i < list.length; i += 1) {
      const row = list[i];
      if (!row || row.role !== "assistant") continue;
      const text = (row.message_text ?? "").trim();
      if (text === "") continue;
      // 往前找紧挨着的那条 user（中间允许夹 assistant 的空回合，但只认最近一条 user）。
      let prevUser: string | undefined;
      for (let j = i - 1; j >= 0; j -= 1) {
        const prev = list[j];
        if (!prev) continue;
        if (prev.role === "user") {
          const p = (prev.message_text ?? "").trim();
          if (p !== "") prevUser = p;
          break;
        }
      }
      pairs.push({ reply: text, prevUser, session, at: String(row.recorded_at ?? "") });
    }
  }
  pairs.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return pairs.slice(0, LIMIT);
}

function head(text: string, n = 46): string {
  const flat = text.replace(/\s+/gu, " ").trim();
  return flat.length <= n ? flat : flat.slice(0, n) + "…";
}

const pairs = loadPairs();
const total = pairs.length;
const withPrev = pairs.filter((p) => p.prevUser !== undefined).length;

const narrationHits = pairs.filter((p) => judgeSelfNarration(p.reply).length > 0);
const restateHits = pairs.filter((p) => p.prevUser !== undefined && judgeRestate(p.reply, p.prevUser).length > 0);

const overlaps = pairs
  .filter((p) => p.prevUser !== undefined)
  .map((p) => restateOverlap(p.reply.slice(0, 60), p.prevUser as string))
  .sort((a, b) => a - b);
const pct = (x: number, n: number): string => (n === 0 ? "—" : ((x / n) * 100).toFixed(1) + "%");
function quantile(q: number): number {
  if (overlaps.length === 0) return 0;
  const i = Math.min(overlaps.length - 1, Math.max(0, Math.round(q * (overlaps.length - 1))));
  return overlaps[i] ?? 0;
}

console.log("=== P5 第三层生产实测（只读） ===");
console.log("agent      : " + AGENT);
console.log("样本       : " + String(total) + " 条真实 assistant 回复（其中 " + String(withPrev) + " 条有前一条 user 原话）");
console.log("self_narration 命中 : " + String(narrationHits.length) + " / " + String(total) + " = " + pct(narrationHits.length, total));
console.log("no_restate     命中 : " + String(restateHits.length) + " / " + String(withPrev) + " = " + pct(restateHits.length, withPrev));
console.log(
  "复述重叠分位: p50=" + quantile(0.5).toFixed(3) + " p90=" + quantile(0.9).toFixed(3) + " p99=" + quantile(0.99).toFixed(3) + " max=" + quantile(1).toFixed(3),
);

function dump(title: string, items: { reply: string; prevUser?: string }[]): void {
  console.log("\n--- " + title + "（前 " + String(Math.min(SHOW, items.length)) + " 条） ---");
  for (const it of items.slice(0, SHOW)) {
    console.log("· " + head(it.reply));
    if (it.prevUser) console.log("   ↑原话 " + head(it.prevUser, 40));
  }
  if (items.length === 0) console.log("（无）");
}

dump("no_self_narration 命中", narrationHits);
dump("no_restate 命中", restateHits);

// 误杀抽查：把「没命中」但开头很像过程叙述的样本挑出来，看判据是不是漏得太松。
const suspicious = pairs.filter(
  (p) => judgeSelfNarration(p.reply).length === 0 && /我(先|这就|现在|马上|正在|接下来)/u.test(p.reply),
);
dump("未命中但含引导词（看是否漏判）", suspicious);
