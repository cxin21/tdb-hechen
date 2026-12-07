/**
 * 巩固通道的执行器：挑一章 → 过五道门 → 让模型回头重写 → 落重述章 + 提案 + 记账。
 *
 * 三件必须守住的语义：
 *  1) 先占键再写章：`insertSoulConsolidateRun` 是 INSERT OR IGNORE + 唯一索引，抢不到就是 duplicate，
 *     不靠「读后写」的时间差；抢到了但写章失败，账上留 created 而 chapter_id 指向的章不存在——
 *     下一轮盖同一周时会被「目标章不存在」自然挡住，不会长出第二条重述。
 *  2) 证据必须是库里真有的 ep-*：用 readSoulEpisodeIdsByIds 精确查，不用「最近 N 条」的窗口集合。
 *  3) 模型输出不合格就当这轮没巩固（outcome=rejected），绝不写一条带结论词的自我史。
 */
import { createHash } from "node:crypto";
import type { SoulConsolidateRunInsert, SoulNarrativeEvidenceRow, SoulNarrativeRow } from "../store/soul-event-types.js";
import {
  CONSOLIDATE_MIN_EVIDENCE,
  consolidateEvidenceHash,
  consolidateKeyOf,
  gateConsolidation,
  type ConsolidateContext,
  type ConsolidateResult,
} from "./consolidate-runner.js";
import type { SoulEpisode } from "./types.js";

/** 一轮最多看几章：只是「找一章能重述的」，不是批量重述。 */
export const CONSOLIDATE_SCAN_CHAPTERS = 6;
export const CONSOLIDATE_EPISODE_SCAN = 80;

export interface ConsolidateRunReport {
  outcome: "created" | "skipped" | "duplicate" | "failed";
  /** ok | no_target | struct | evidence_missing | cooldown | model_rejected | duplicate | failed */
  code: string;
  chapterId?: string;
  proposals?: number;
}

/**
 * 只用得上九个方法。全部写成方法签名而不是函数属性：真实 store 的形参是
 * CoreTenant / SoulNarrativeListFilter 这类窄类型，函数属性在 strictFunctionTypes 下
 * 对 unknown 形参不兼容；方法签名是双变的，这里只要「调用形状对得上」。
 */
export interface ConsolidateRunStorePort {
  listSoulNarrativeChapters?(
    tenant: unknown,
    filter?: unknown,
  ): SoulNarrativeRow[] | Promise<SoulNarrativeRow[]>;
  listSoulNarrativeEvidence?(
    tenant: unknown,
    chapterId: string,
  ): SoulNarrativeEvidenceRow[] | Promise<SoulNarrativeEvidenceRow[]>;
  readSoulEpisodeIdsByIds?(tenant: unknown, ids: readonly string[]): Set<string> | Promise<Set<string>>;
  getSoulConsolidateRun?(
    tenant: unknown,
    key: string,
  ): { outcome?: string; chapter_id?: string | null } | null | Promise<{ outcome?: string; chapter_id?: string | null } | null>;
  latestSoulConsolidateRunAt?(tenant: unknown, chapterId: string): string | null | Promise<string | null>;
  insertSoulConsolidateRun?(
    tenant: unknown,
    input: SoulConsolidateRunInsert,
  ): { inserted: boolean } | Promise<{ inserted: boolean }>;
  commitSoulNarrativeChapter?(
    tenant: unknown,
    input: unknown,
  ): { inserted: boolean; superseded: number } | Promise<{ inserted: boolean; superseded: number }>;
  listSoulEpisodes?(tenant: unknown, filter?: unknown): SoulEpisode[] | Promise<SoulEpisode[]>;
  insertSoulSelfModelProposal?(
    tenant: unknown,
    input: unknown,
  ): { inserted: boolean } | Promise<{ inserted: boolean }>;
}

function sha1(input: string): string {
  return createHash("sha1").update(input).digest("hex");
}

function msOf(value: unknown): number {
  const raw = String(value ?? "");
  if (raw === "") return Number.NaN;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : Number.NaN;
}

function dayOf(value: unknown): string {
  const raw = String(value ?? "");
  return /^\d{4}-\d{2}-\d{2}/u.test(raw) ? raw.slice(0, 10) : "";
}

export async function runConsolidation(input: {
  store: ConsolidateRunStorePort;
  tenant: unknown;
  /** 租户戳（narrative.ts 的 tenantTagOf 同一口径），进幂等键。 */
  tenantTag: string;
  now: string;
  consolidate: (ctx: ConsolidateContext) => Promise<ConsolidateResult | null>;
  logger?: { warn?: (msg: string) => void };
}): Promise<ConsolidateRunReport> {
  const { store, tenant, now } = input;
  if (typeof store.listSoulNarrativeChapters !== "function" || typeof store.commitSoulNarrativeChapter !== "function") {
    return { outcome: "skipped", code: "no_target" };
  }
  const chapters = (await Promise.resolve(store.listSoulNarrativeChapters(tenant, { status: "active", limit: 26 }))) ?? [];
  // 最早的那一周先回看：新章还在眼前，回头看它写不出新东西。
  const candidates = (Array.isArray(chapters) ? chapters : [])
    .filter((row) => String(row?.status ?? "active") === "active" && String(row?.revision_kind ?? "weekly") === "weekly")
    .sort((a, b) => (msOf(a.period_start) || 0) - (msOf(b.period_start) || 0))
    .slice(0, CONSOLIDATE_SCAN_CHAPTERS);
  if (candidates.length === 0) return { outcome: "skipped", code: "no_target" };

  let episodes: SoulEpisode[] = [];
  if (typeof store.listSoulEpisodes === "function") {
    const rows = await Promise.resolve(store.listSoulEpisodes(tenant, { limit: CONSOLIDATE_EPISODE_SCAN, includeArchived: true }));
    episodes = Array.isArray(rows) ? rows : [];
  }
  const byId = new Map<string, SoulEpisode>();
  for (const episode of episodes) {
    const id = String(episode?.episodeId ?? "");
    if (id !== "") byId.set(id, episode);
  }

  let lastGate = "no_target";
  for (const target of candidates) {
    const evidenceRows = typeof store.listSoulNarrativeEvidence === "function"
      ? ((await Promise.resolve(store.listSoulNarrativeEvidence(tenant, String(target.chapter_id)))) ?? [])
      : [];
    const evidenceIds = Array.from(new Set((Array.isArray(evidenceRows) ? evidenceRows : [])
      .map((row) => String(row?.event_id ?? ""))
      .filter((id) => id !== "")));
    const verifiedIds = typeof store.readSoulEpisodeIdsByIds === "function"
      ? await Promise.resolve(store.readSoulEpisodeIdsByIds(tenant, evidenceIds))
      : undefined;
    const lastRunAt = typeof store.latestSoulConsolidateRunAt === "function"
      ? await Promise.resolve(store.latestSoulConsolidateRunAt(tenant, String(target.chapter_id)))
      : null;
    const gate = gateConsolidation({ target, evidenceIds, verifiedIds, lastRunAt, now });
    lastGate = gate.code;
    if (!gate.ok) continue;

    const evidenceHash = consolidateEvidenceHash(evidenceIds, [
      { chapterId: String(target.chapter_id), version: Number(target.version ?? 1), hash: String(target.hash ?? "") },
    ]);
    const key = consolidateKeyOf({
      tenantTag: input.tenantTag,
      windowStart: String(target.period_start ?? ""),
      windowEnd: String(target.period_end ?? ""),
      evidenceHash,
    });
    const previous = typeof store.getSoulConsolidateRun === "function"
      ? await Promise.resolve(store.getSoulConsolidateRun(tenant, key))
      : null;
    if (previous && String(previous.outcome ?? "created") !== "rejected") {
      return { outcome: "duplicate", code: "duplicate", chapterId: String(previous?.chapter_id ?? "") || undefined };
    }

    const ctxEpisodes = evidenceIds
      .map((id) => byId.get(id))
      .filter((ep): ep is SoulEpisode => ep !== undefined)
      .sort((a, b) => (msOf(a.at) || 0) - (msOf(b.at) || 0));
    if (ctxEpisodes.length < CONSOLIDATE_MIN_EVIDENCE) {
      lastGate = "evidence_missing";
      continue;
    }
    const result = await input.consolidate({
      target: {
        chapterId: String(target.chapter_id),
        periodStart: String(target.period_start ?? ""),
        periodEnd: String(target.period_end ?? ""),
        title: String(target.title ?? ""),
        summary: String(target.summary ?? ""),
      },
      episodes: ctxEpisodes,
      now,
    });

    const chapterId = "narr-" + sha1(key).slice(0, 16);
    const evidenceDays = Array.from(new Set(ctxEpisodes.map((ep) => dayOf(ep.at)).filter((day) => day !== ""))).sort();
    const windowStart = ctxEpisodes.map((ep) => String(ep.at ?? "")).sort()[0] ?? String(target.period_start ?? "");
    const windowEnd = ctxEpisodes.map((ep) => String(ep.at ?? "")).sort().slice(-1)[0] ?? String(target.period_end ?? "");

    if (result === null) {
      // 模型这轮没写出合格的重述：记 rejected（不冒充 created，账上不出现指向空章的行），
      // 冷却照旧从这次算起——同一批证据 30 天内不再烧一次调用。
      if (typeof store.insertSoulConsolidateRun === "function") {
        await Promise.resolve(store.insertSoulConsolidateRun(tenant, {
          // 被拒的尝试用「一次一键」：它只进审计与冷却，不用来短路下一轮。
          // 若与成功键同名，这条空壳行会让 30 天后的重试永远判成 duplicate。
          consolidate_key: key + "|r" + sha1(now).slice(0, 8),
          target_chapter_id: String(target.chapter_id),
          window_start: String(target.period_start ?? ""),
          window_end: String(target.period_end ?? ""),
          evidence_hash: evidenceHash,
          evidence_ids_json: JSON.stringify(evidenceIds.slice().sort()),
          outcome: "rejected",
          chapter_id: null,
          at: now,
        }));
      }
      return { outcome: "skipped", code: "model_rejected" };
    }

    // 先占键再写章：抢不到就是重复，绝不写第二条重述（并发两轮里只有一轮 inserted=true）。
    const claim = typeof store.insertSoulConsolidateRun === "function"
      ? await Promise.resolve(store.insertSoulConsolidateRun(tenant, {
          consolidate_key: key,
          target_chapter_id: String(target.chapter_id),
          window_start: String(target.period_start ?? ""),
          window_end: String(target.period_end ?? ""),
          evidence_hash: evidenceHash,
          evidence_ids_json: JSON.stringify(evidenceIds.slice().sort()),
          outcome: "created",
          chapter_id: chapterId,
          at: now,
        }))
      : { inserted: true };
    if (!claim.inserted) return { outcome: "duplicate", code: "duplicate", chapterId };

    try {
      await Promise.resolve(store.commitSoulNarrativeChapter(tenant, {
        chapter: {
          chapter_id: chapterId,
          period_start: String(target.period_start ?? ""),
          period_end: String(target.period_end ?? ""),
          title: result.title,
          summary: result.summary,
          turning_points_json: "[]",
          lessons_json: JSON.stringify(result.lessons),
          hash: sha1(result.title + "|" + result.summary).slice(0, 16),
          supersedes_id: String(target.chapter_id),
          status: "active",
          created_at: now,
          salience: Number(target.salience ?? 0.5),
          revision_kind: "retrospective_revision",
          retro_of_chapter_id: String(target.chapter_id),
          evidence_window_start: windowStart,
          evidence_window_end: windowEnd,
          consolidate_key: key,
        },
        evidence: ctxEpisodes.slice(0, 6).map((ep) => ({ chapter_id: chapterId, event_id: String(ep.episodeId ?? "") })),
        supersedeIds: [String(target.chapter_id)],
      }));
    } catch (err) {
      input.logger?.warn?.("[soul-consolidate] 写重述章失败：" + (err instanceof Error ? err.message : String(err)));
      return { outcome: "failed", code: "failed", chapterId };
    }

    let proposals = 0;
    if (typeof store.insertSoulSelfModelProposal === "function") {
      for (const proposal of result.proposals ?? []) {
        try {
          const inserted = await Promise.resolve(store.insertSoulSelfModelProposal(tenant, {
            kind: proposal.kind,
            statement: proposal.statement,
            evidence_event_ids_json: JSON.stringify(proposal.evidenceEpisodeIds.slice().sort()),
            evidence_days_json: JSON.stringify(evidenceDays),
            source_chapter_id: chapterId,
            consolidate_key: key,
            created_at: now,
          }));
          if (inserted.inserted) proposals += 1;
        } catch (err) {
          input.logger?.warn?.("[soul-consolidate] 提案落库失败：" + (err instanceof Error ? err.message : String(err)));
        }
      }
    }
    return { outcome: "created", code: "ok", chapterId, proposals };
  }
  return { outcome: "skipped", code: lastGate };
}