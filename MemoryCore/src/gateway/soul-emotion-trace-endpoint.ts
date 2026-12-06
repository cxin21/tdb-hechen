/**
 * ADR-0032 E9：GET /v3/soul/emotion/trace —— 每轮自评的时间轴（含「缺席」）。
 *
 * 合同：
 *   - 纯读：只调 listSoulEmotionTurns / listSoulEmotions，不写任何表。
 *   - 没有读数的轮次**也在时间轴上**（status:"miss" + miss 原因码）。这是这张表存在的
 *     全部理由：只列命中行的话，「这一轮没读到」与「这一轮没发生」长得一模一样，
 *     命中率掉下来时看不出是模型超时还是链路断了。
 *   - before/after 按 turnId 挂回去；同 turnId 重放是幂等的，所以不会重复挂。
 *     没有就不给（null），不拿上一条读数凑数——凑出来的行是一条假时间戳。
 *   - 失败即降级：store 未就绪或缺读方法 → 503 soul_emotion_trace_unavailable；
 *     读异常 → 503 soul_emotion_trace_failed。信封与 /v3/soul/emotions 同形（{code,data}）。
 */
import type { URL } from "node:url";
import type { ServerResponse } from "node:http";
import type { CoreTenant, IMemoryStore } from "../core/store/types.js";
import type { SoulEmotionRecord, SoulEmotionTurnRecord } from "../core/soul/types.js";

/** 一次最多回多少轮（URL 不该能拉出无限长清单）。 */
export const SOUL_EMOTION_TRACE_LIMIT_DEFAULT = 50;
export const SOUL_EMOTION_TRACE_LIMIT_MAX = 200;

/** 窗口默认 / 上限（小时）。默认一天：够看「最近是不是开始缺席」，又不至于把库拉穿。 */
export const SOUL_EMOTION_TRACE_HOURS_DEFAULT = 24;
export const SOUL_EMOTION_TRACE_HOURS_MAX = 24 * 30;

export interface SoulEmotionTraceRouteDeps {
  getStore: () => IMemoryStore | null;
  logger?: { info?: (msg: string) => void; warn?: (msg: string) => void };
  /** 测试注入用的「现在」；缺省取真实时钟。 */
  now?: () => string;
}

function tenantOf(url: URL): CoreTenant {
  const pick = (k: string): string => {
    const v = url.searchParams.get(k);
    return v && v.trim() !== "" ? v.trim() : "default";
  };
  return { teamId: pick("team"), userId: pick("user"), agentId: pick("agent") };
}

/** 一条读数在时间轴上的样子：只给事实（时刻/对象/标签/两轴/原话），不给判断。 */
function readingOf(row: SoulEmotionRecord): Record<string, unknown> {
  return {
    at: row.at,
    object: row.object,
    label: row.label === "" ? null : row.label,
    valence: row.valence,
    arousal: row.arousal,
    evidenceQuote: row.evidenceQuote ?? null,
  };
}

/** 把 before/after 两行按 turnId 归拢；同 turnId 有多条时取最后写入的那条（at 最大）。 */
function groupByTurn(rows: SoulEmotionRecord[]): Map<string, { before: SoulEmotionRecord | null; after: SoulEmotionRecord | null }> {
  const out = new Map<string, { before: SoulEmotionRecord | null; after: SoulEmotionRecord | null }>();
  for (const row of rows) {
    const turnId = typeof row.turnId === "string" ? row.turnId : "";
    if (turnId === "") continue;
    const slot = out.get(turnId) ?? { before: null, after: null };
    const phase = row.phase === "before" ? "before" : row.phase === "after" ? "after" : null;
    // 旧行（phase 为 null）不进时间轴：它们没有「这一轮」的身份，挂上去就是猜。
    if (phase === null) continue;
    const prev = slot[phase];
    if (prev === null || String(row.at) >= String(prev.at)) slot[phase] = row;
    out.set(turnId, slot);
  }
  return out;
}

/** 窗口起点：按小时数往前推；hours 越界即夹到 [1, 上限]。 */
function windowStart(now: string, hours: number): string {
  const to = Date.parse(now);
  if (!Number.isFinite(to)) return now;
  return new Date(to - hours * 3600_000).toISOString();
}

/**
 * GET /v3/soul/emotion/trace
 *   参数：team/user/agent（缺省 default）、limit（轮数，默认 50，上限 200）、
 *         hours（窗口小时数，默认 24，上限 720）。
 *   返回：{ code:0, data:{ window, stats, turns:[…] } }。
 *   stats.status = "ok" | "skipped"：账本没实现时显式 skipped，不冒充 0 命中。
 */
export async function handleSoulEmotionTraceRoute(
  url: URL,
  method: string,
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void,
  res: ServerResponse,
  deps: SoulEmotionTraceRouteDeps,
): Promise<boolean> {
  if (method !== "GET" || url.pathname !== "/v3/soul/emotion/trace") return false;
  const tenant = tenantOf(url);
  const store = deps.getStore();
  if (!store || typeof store.listSoulEmotionTurns !== "function") {
    sendJson(res, 503, { code: 503, message: "soul_emotion_trace_unavailable" });
    return true;
  }
  const rawLimitText = (url.searchParams.get("limit") ?? "").trim();
  const rawLimit = rawLimitText === "" ? Number.NaN : Number(rawLimitText);
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(SOUL_EMOTION_TRACE_LIMIT_MAX, Math.floor(rawLimit)))
    : SOUL_EMOTION_TRACE_LIMIT_DEFAULT;
  const rawHoursText = (url.searchParams.get("hours") ?? "").trim();
  const rawHours = rawHoursText === "" ? Number.NaN : Number(rawHoursText);
  const hours = Number.isFinite(rawHours)
    ? Math.max(1, Math.min(SOUL_EMOTION_TRACE_HOURS_MAX, Math.floor(rawHours)))
    : SOUL_EMOTION_TRACE_HOURS_DEFAULT;
  const now = deps.now?.() ?? new Date().toISOString();
  const since = windowStart(now, hours);
  try {
    const turns: SoulEmotionTurnRecord[] =
      (await Promise.resolve(store.listSoulEmotionTurns(tenant, { limit, since }))) ?? [];
    const stats =
      typeof store.emotionTurnStats === "function"
        ? await Promise.resolve(store.emotionTurnStats(tenant, { since }))
        : null;
    // 读数取窗口内的一段足够长的切片：turn 数上限 200、每轮最多两行，500 条够挂。
    const readings =
      typeof store.listSoulEmotions === "function"
        ? ((await Promise.resolve(store.listSoulEmotions(tenant, { limit: 500, since }))) ?? [])
        : [];
    const byTurn = groupByTurn(readings);
    sendJson(res, 200, {
      code: 0,
      data: {
        window: { since, to: now, hours },
        stats:
          stats === null
            ? { status: "skipped", reason: "emotionTurnStats 未实现" }
            : {
                status: "ok",
                total: stats.total,
                hits: stats.hits,
                misses: stats.misses,
                // 命中率 = 真读到读数的轮次占比。total 为 0 时给 null：0/0 不是 0%。
                hitRate: stats.total > 0 ? Math.round((stats.hits / stats.total) * 1000) / 1000 : null,
                byMiss: stats.byMiss,
              },
        turns: turns.map((t) => {
          const slot = byTurn.get(t.turnId);
          return {
            turnId: t.turnId,
            at: t.at,
            session: t.sessionId ?? "",
            status: t.status,
            miss: t.miss ?? null,
            traceId: t.traceId ?? null,
            before: slot?.before ? readingOf(slot.before) : null,
            after: slot?.after ? readingOf(slot.after) : null,
          };
        }),
      },
    });
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    deps.logger?.warn?.("[soul-emotion-trace-endpoint] read failed: " + message);
    sendJson(res, 503, { code: 503, message: "soul_emotion_trace_failed" });
    return true;
  }
}
