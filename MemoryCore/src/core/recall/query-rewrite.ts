/**
 * B3（W4）查询改写：把「这一轮短句、带指代的话」结合最近几轮用户原话，改写成一句自足的检索句子。
 *
 * 与 query-expand 的分工（两者不是一件事，别互相替代）：
 *   query-expand  → 只往 FTS 里加同义词/上位词（词面足迹变宽），向量路不动；
 *   query-rewrite → 换掉的正是「检索问题本身」，向量路也消费——因为「那这个呢 / 为什么」
 *                   这类话缺的是对象，不是缺同义词。
 *
 * 三条硬约束（决定了这里为什么长这样）：
 * 1) 热路预算：recall.timeoutMs 缺省 5000ms，而 query-expand 的 journal 已经证明
 *    「帽内等不到 LLM」是常态（config.ts 里 82 轮分档：只有缓存命中与顶满帽两个模态）。
 *    所以本地拼接（最近原话 + 本轮）**先算好**，LLM 只是加分项；帽内没返回就用拼接句。
 * 2) 不改语义入口：意图判定、时间窗解析、当下时态、assistant-recall 路由、结论层仍吃原文。
 *    改写一旦参与这些判定，「你之前说」这类路由信号会被抹掉——只换检索文本。
 * 3) 门要窄：长句自己就自足，改写纯亏时延；只在「短句」或「带指代/省略标记」时才动手。
 *
 * 失败语义（与 expand 同纪律）：任何失败/超时/空结果 → 用拼接句；拼接句为空 → 原文。
 * 全部路径都返回一个可直接用于检索的字符串，不存在「改写失败导致本轮不召回」。
 */
import type { Logger } from "../types.js";
import { resolveQueryExpansionRunner } from "./query-expand.js";

/** LLM runner 最小面（与 ExpansionRunner 同形；扩展开关与运行器复用同一个：
 *  它不是「扩展专用」，只是拿 llm 配置构造 standalone runner 的入口）。 */
export interface QueryRewriteRunner {
  run(params: {
    prompt: string;
    systemPrompt?: string;
    taskId: string;
    timeoutMs?: number;
    maxTokens?: number;
  }): Promise<string>;
}

/** 改写旋钮（config 透传见 src/config.ts recall.queryRewrite）。 */
export interface QueryRewriteConfig {
  enabled: boolean;
  /** 带多少轮最近用户原话（只看用户说的话，不看助手回复）。 */
  maxTurns: number;
  /** 热路等待帽（ms）：帽内 LLM 没返回就用拼接句。 */
  timeoutMs: number;
  /** 正缓存 TTL（同句同上下文不重复外呼）。 */
  ttlMs: number;
  /** 失败负缓存 TTL（故障期不逐请求重付 RTT）。 */
  negativeTtlMs: number;
  /** 改写句总长上限（保证不会把检索文本撑成一段话）。 */
  maxChars: number;
  /** 触发阈值：原文不超过这么多字才改写（长句自己就自足）。 */
  triggerMaxChars: number;
}

export const QUERY_REWRITE_DEFAULTS: QueryRewriteConfig = {
  enabled: true,
  maxTurns: 3,
  timeoutMs: 1200,
  ttlMs: 600_000,
  negativeTtlMs: 60_000,
  maxChars: 240,
  triggerMaxChars: 24,
};

export const QUERY_REWRITE_TASK_ID = "recall-query-rewrite";

/** 推理模型会把 thinking 挤进输出预算：给足 2048 才拿得到一句完整改写（expand 同教训）。 */
export const QUERY_REWRITE_MAX_TOKENS_OVERRIDE = 2048;

/**
 * 指代/省略标记：出现这些词说明「这一句缺对象」，需要上下文补。
 * 只在前 60 字内查（长句里的「然后」多半是叙述连接词，不是省略指代）。
 */
const REFERENTIAL_MARKERS: readonly string[] = [
  "这个",
  "那个",
  "这件事",
  "它",
  "上面",
  "刚才",
  "上次",
  "之前",
  "继续",
  "还有",
  "然后",
  "为什么",
  "怎么办",
  "怎么搞",
  "是不是",
  "能不能",
  "同上",
  "一样",
  "也是",
  "呢",
  "吗",
];

/** 标记检查窗口（字）：超过这个长度的句子即使含标记也不当省略句处理。 */
const MARKER_WINDOW_CHARS = 60;

/** 单轮原话在拼接句里的截断长度（字）：留住话题名词，不把上一整段搬进检索句。 */
const TURN_CLIP_CHARS = 80;

function collapse(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

/** 按码点截断（不切坏代理对；中文一字一码点）。 */
function clip(raw: string, maxChars: number): string {
  const chars = Array.from(raw);
  if (chars.length <= maxChars) return raw;
  return chars.slice(0, maxChars).join("");
}

/**
 * 要不要改写（纯函数、零 I/O）：
 *   - 开关关 / 没有上下文可补 → 不改；
 *   - 原文空 → 不改；
 *   - 短句（<= triggerMaxChars）→ 改；
 *   - 含指代标记且整句不超过 MARKER_WINDOW_CHARS → 改；
 *   - 其余（长且自足）→ 不改。
 */
export function shouldRewrite(
  text: string,
  recentTurns: readonly string[],
  cfg: QueryRewriteConfig = QUERY_REWRITE_DEFAULTS,
): boolean {
  if (!cfg.enabled) return false;
  if (recentTurns.length === 0) return false;
  const t = collapse(text);
  if (t === "") return false;
  const chars = Array.from(t).length;
  if (chars <= cfg.triggerMaxChars) return true;
  if (chars > MARKER_WINDOW_CHARS) return false;
  return REFERENTIAL_MARKERS.some((m) => t.includes(m));
}

/**
 * 本地拼接（确定性兜底，永远能算出来）：最近若干轮用户原话 + 这一轮。
 * 超出 maxChars 时**先丢最旧的轮次**，永不截断当前这句——当前这句是检索的锚点。
 * 与原句相同的轮次先剔掉（L0 里本轮可能已经落库了）。
 */
export function stitchQuery(
  text: string,
  recentTurns: readonly string[],
  cfg: QueryRewriteConfig = QUERY_REWRITE_DEFAULTS,
): string {
  const cur = collapse(text);
  if (cur === "") return "";
  if (!cfg.enabled) return cur;
  const turns = recentTurns
    .map((t) => collapse(t))
    .filter((t) => t !== "" && t !== cur)
    .slice(-Math.max(1, cfg.maxTurns));
  if (turns.length === 0) return cur;
  const budget = cfg.maxChars - cur.length - 1;
  if (budget <= 0) return cur;
  const kept: string[] = [];
  let used = 0;
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const piece = clip(turns[i], TURN_CLIP_CHARS);
    const cost = piece.length + (kept.length > 0 ? 1 : 0);
    if (used + cost > budget) break;
    kept.unshift(piece);
    used += cost;
  }
  if (kept.length === 0) return cur;
  return kept.join("；") + "；" + cur;
}

/**
 * 改写 prompt（零语料泄漏的纪律同 expand：只给原文，不给任何记忆内容）。
 * 明确要求「补齐对象、保留原词、不要回答」——模型很容易把改写做成作答。
 */
export function buildRewritePrompt(
  text: string,
  recentTurns: readonly string[],
  cfg: QueryRewriteConfig = QUERY_REWRITE_DEFAULTS,
): string {
  const cur = collapse(text);
  const turns = recentTurns
    .map((t) => collapse(t))
    .filter((t) => t !== "" && t !== cur)
    .slice(-Math.max(1, cfg.maxTurns));
  const head = [
    "你是检索查询改写器。",
    "下面给出最近几轮用户原话，以及用户刚说的这一句。",
    "把这一句改写成一句独立可检索的查询句：把代词和省略的指代对象补出来，保留用户原来的用词。",
    "不要回答问题，不要解释，不要加引号，只输出改写后的那一句。",
    "如果这一句本身已经自足、不需要补对象，就原样输出。",
  ];
  if (turns.length > 0) {
    head.push("最近几轮用户原话：");
    for (const t of turns) head.push("- " + clip(t, TURN_CLIP_CHARS));
  }
  head.push("这一句：" + cur);
  return head.join("\n");
}

/**
 * 解析防御（纯函数）：
 *   - 只取第一个非空行（模型常带解释或后附答案）；
 *   - 去掉「改写：」「检索句：」之类前缀与包裹引号；
 *   - 空白折叠；空串 → undefined（调用侧回退拼接句）；
 *   - 超长按 maxChars 截断。
 */
export function parseRewrite(raw: string, maxChars: number = QUERY_REWRITE_DEFAULTS.maxChars): string | undefined {
  if (typeof raw !== "string") return undefined;
  let line = "";
  for (const candidate of raw.split(/\r?\n/)) {
    const t = collapse(candidate);
    if (t !== "") {
      line = t;
      break;
    }
  }
  if (line === "") return undefined;
  line = line.replace(/^(改写|检索句|检索查询|查询|query)(\s*[:：]\s*)/i, "").trim();
  line = line.replace(/^["\u201c\u2018\u300c「]+/, "").replace(/["\u201d\u2019\u300d」]+$/, "").trim();
  if (line === "") return undefined;
  return clip(line, Math.max(1, maxChars));
}

// ── 缓存（正：改写结果；负：失败时刻）——Map + TTL + 上界 FIFO 驱逐 ──

interface RewriteCacheEntry {
  text: string;
  at: number;
}

const rewriteCache = new Map<string, RewriteCacheEntry>();
const rewriteFailureCache = new Map<string, number>();
const REWRITE_CACHE_MAX = 200;
const REWRITE_FAILURE_CACHE_MAX = 200;

function evictOldestFifo(map: Map<string, unknown>, max: number): void {
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) return;
    map.delete(oldest);
  }
}

function cacheKeyOf(text: string, recentTurns: readonly string[]): string {
  return [collapse(text), ...recentTurns.map((t) => collapse(t))].join("\u0001");
}

/** 测试用：清空进程级缓存（生产不需要）。 */
export function resetQueryRewriteCache(): void {
  rewriteCache.clear();
  rewriteFailureCache.clear();
}

export interface RewriteOutcome {
  /** 检索用的查询句（永远非空：最差等于原文）。 */
  text: string;
  /** llm=模型改的 / cache=命中正缓存 / stitch=本地拼接（含超时、失败、空结果）/ raw=不需要改。 */
  source: "llm" | "cache" | "stitch" | "raw";
}

/**
 * journal / LayeredRecallOutcome 观测字段（B3 收口）。
 *
 * 只有「检索文本真的变了」才存在——缺字段 = 本轮没改写（门未命中 / 开关关 /
 * 无上下文 / LLM 原样返回）。这个口径很关键：如果无条件写一条 rewrite，journal
 * 消费者就无法区分「改写了但改成一样」与「压根没跑」，也就没法判断改写值不值那 1200ms。
 */
export interface QueryRewriteObservation {
  /** llm=模型改的 / cache=正缓存命中 / stitch=本地拼接（超时、失败、空结果）。 */
  source: "llm" | "cache" | "stitch";
  /** 原文长度（UTF-16），与 journal 其它 chars 字段同口径。 */
  rawChars: number;
  /** 送进检索的句子长度。 */
  queryChars: number;
  /** 参与拼接的最近用户轮数。 */
  turns: number;
}

/** 把一次改写结果压成观测字段；没改动 → undefined（不写字段，见接口注释）。 */
export function toRewriteObservation(
  raw: string,
  outcome: RewriteOutcome,
  turns: number,
): QueryRewriteObservation | undefined {
  if (outcome.source === "raw") return undefined;
  if (outcome.text === raw) return undefined;
  return {
    source: outcome.source,
    rawChars: raw.length,
    queryChars: outcome.text.length,
    turns: Math.max(0, Math.floor(turns) || 0),
  };
}

const TIMEOUT = Symbol("query-rewrite-timeout");

/**
 * 改写主入口：门 → 拼接兜底 → 正缓存 → 负缓存 → LLM（帽内竞速）→ 失败回落拼接。
 *
 * 迟到结果的处理：帽内没返回时 promise 继续跑，**跑完照样写正缓存**——下一轮同一句
 * （用户重复问、或重试）即时命中，不再付 RTT。这与 expand 的 hotPath 语义一致。
 */
export async function rewriteRecallQuery(params: {
  text: string;
  recentTurns: readonly string[];
  runner?: QueryRewriteRunner;
  cfg?: QueryRewriteConfig;
  logger?: Logger;
}): Promise<RewriteOutcome> {
  const cfg = params.cfg ?? QUERY_REWRITE_DEFAULTS;
  const raw = params.text;
  if (!shouldRewrite(raw, params.recentTurns, cfg)) return { text: raw, source: "raw" };
  const stitched = stitchQuery(raw, params.recentTurns, cfg);
  const key = cacheKeyOf(raw, params.recentTurns);
  const now = Date.now();
  const hit = rewriteCache.get(key);
  if (hit !== undefined && cfg.ttlMs > 0 && now - hit.at < cfg.ttlMs) {
    return { text: hit.text, source: "cache" };
  }
  const failedAt = rewriteFailureCache.get(key);
  if (failedAt !== undefined && cfg.negativeTtlMs > 0 && now - failedAt < cfg.negativeTtlMs) {
    return { text: stitched, source: "stitch" };
  }
  if (params.runner === undefined) return { text: stitched, source: "stitch" };
  const prompt = buildRewritePrompt(raw, params.recentTurns, cfg);
  const pending = (async (): Promise<string | null> => {
    try {
      const out = await params.runner!.run({
        prompt,
        taskId: QUERY_REWRITE_TASK_ID,
        maxTokens: QUERY_REWRITE_MAX_TOKENS_OVERRIDE,
        timeoutMs: cfg.timeoutMs,
      });
      const parsed = parseRewrite(out, cfg.maxChars);
      if (parsed === undefined) {
        rewriteFailureCache.set(key, Date.now());
        evictOldestFifo(rewriteFailureCache, REWRITE_FAILURE_CACHE_MAX);
        return null;
      }
      if (cfg.ttlMs > 0) {
        rewriteCache.set(key, { text: parsed, at: Date.now() });
        evictOldestFifo(rewriteCache, REWRITE_CACHE_MAX);
      }
      return parsed;
    } catch (err) {
      rewriteFailureCache.set(key, Date.now());
      evictOldestFifo(rewriteFailureCache, REWRITE_FAILURE_CACHE_MAX);
      params.logger?.debug?.(
        "[memory-tdai][query-rewrite] LLM failed: " + (err instanceof Error ? err.message : String(err)),
      );
      return null;
    }
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMEOUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMEOUT), Math.max(1, cfg.timeoutMs));
    timer?.unref?.();
  });
  pending.catch(() => undefined);
  let settled: string | null | typeof TIMEOUT;
  try {
    settled = await Promise.race([pending, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (settled === TIMEOUT) return { text: stitched, source: "stitch" };
  if (settled === null) return { text: stitched, source: "stitch" };
  return { text: settled, source: "llm" };
}

/**
 * 从 L0 取「最近几轮用户原话」（只读、零写库）。
 *
 * 为什么用 L0 而不是让插件把上下文传进来：插件确实握着 recentUserTexts，但那要改
 * /v3/recall 的请求体 schema（插件+网关两处契约），而 L0 就在本服务里、一条索引查询
 * 即可——钩子路与端点路还能共用同一份实现。只取 role=user：助手的回复是「她做了什么」，
 * 不是「他在问什么」。
 *
 * store 不提供该方法（老存储/测试替身）→ 返回 []，改写自然退化为原文。
 */
export async function recentUserTurns(
  store:
    | {
        recentL0Messages?: (
          tenant?: { teamId: string; userId: string; agentId: string },
          opts?: { sinceDays?: number; maxMessages?: number; sinceIso?: string; nowIso?: string },
        ) => unknown;
      }
    | undefined,
  tenant: { teamId: string; userId: string; agentId: string },
  opts?: { sessionKey?: string; limit?: number },
): Promise<string[]> {
  const fn = store?.recentL0Messages;
  if (typeof fn !== "function") return [];
  const limit = Math.max(1, Math.floor(opts?.limit ?? QUERY_REWRITE_DEFAULTS.maxTurns));
  let rows: unknown;
  try {
    rows = await fn.call(store, tenant, { sinceDays: 1, maxMessages: Math.max(24, limit * 8) });
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  const sessionKey = (opts?.sessionKey ?? "").trim();
  const out: string[] = [];
  for (const row of rows) {
    const r = row as { role?: unknown; message_text?: unknown; session_id?: unknown; session_key?: unknown };
    if (r === null || typeof r !== "object") continue;
    if (r.role !== "user") continue;
    if (sessionKey !== "") {
      const sid = typeof r.session_id === "string" && r.session_id !== "" ? r.session_id : r.session_key;
      if (typeof sid === "string" && sid !== "" && sid !== sessionKey) continue;
    }
    if (typeof r.message_text !== "string") continue;
    const t = collapse(r.message_text);
    if (t === "") continue;
    out.push(t);
  }
  // 连续重复只留一条（同一句话被记两遍时不该占两个上下文槽）。
  const dedup: string[] = [];
  for (const t of out) {
    if (dedup.length > 0 && dedup[dedup.length - 1] === t) continue;
    dedup.push(t);
  }
  return dedup.slice(-limit);
}

/** 复用扩展的运行器构造（它不是扩展专用：只是「拿 llm 配置造 standalone runner」）。 */
export { resolveQueryExpansionRunner as resolveQueryRewriteRunner };
