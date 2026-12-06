/**
 * 判据6「回复体现」探针 —— 从第一性原理重写，替掉「照抄率」这个错误口径。
 *
 * 旧口径（插件 `dsh-plugin/src/persona-card.ts` 的 usageProbe）：拿卡**原文行**的 4-gram
 * 去撞助手回复，要求某一行 ≥50% 的 4-gram 出现在同一条回复里。问题是这张卡是**风格卡**：
 * 它规定的是「句子短」「把决定权递回去」「爱用『说一声』『等你拍板』『要不要我』」这类**短语**，
 * 没有任何一行会被整句复述。于是旧口径在结构上恒 0——它测的是「照抄」，不是「体现」。
 * 生产 `stats.usage.withOverlap` 长期为 0 就是这个设计缺陷的读数，不能当作「人格没起作用」的证据，
 * 也不能反过来当作证据（它压根不为 0 之外的值留出可能）。
 *
 * 新口径：卡自己用「」把说话习惯引出来（ADR-0028 v13 的卡格式），所以「回复体现人格」
 * 可判读地定义为「回复里出现了卡所声明的签名短语」。度量：命中条数、命中率、按短语分布，
 * 并以「账本首行时间」把同租户回复切成 before/after 两段做同期对照，减少昼夜与任务类型噪声。
 *
 * 口径边界（必须随读数一起写进报告）：
 *   - 词面命中只说明「说话方式被采纳」，不证明因果，也不证明读者感知到人格；
 *     因果要靠 A/B（`.scratch/soul-fulltest/ab-20261120`，同模型开关卡两臂）。
 *   - 回复来自 `l0_conversations`（role='assistant'）。L0 缺行时本探针如实报 `replies: 0` 并带 note，
 *     不许把「没数据」报成「没体现」。
 */

/** 只依赖 node:sqlite 的最小面：写测试时给个假对象即可，不引入 store 依赖。 */
export interface EmbodimentDb {
  prepare(sql: string): { all(...params: unknown[]): unknown[] };
}

export interface EmbodimentSegment {
  /** 段内助手回复条数。 */
  replies: number;
  /** 命中至少一条签名短语的回复条数。 */
  withSignature: number;
  /** withSignature / replies（0 条时 0，不是 NaN）。 */
  hitRate: number;
  /** 段内回复的平均句长（字符/句），用于「句子短」这条卡指令的旁证。 */
  avgSentenceLen: number;
}

export interface EmbodimentSample {
  recordId: string;
  sessionKey: string;
  ts: string;
  hits: string[];
  excerpt: string;
}

export interface EmbodimentResult {
  /** 参与判定的签名短语条数（词表规模）。 */
  signatures: number;
  /** 窗口内助手回复条数（全段）。 */
  replies: number;
  withSignature: number;
  hitRate: number;
  /** 全段平均句长。 */
  avgSentenceLen: number;
  /** 按短语的命中条数（降序），空数组=一条都没命中。 */
  bySignature: Record<string, number>;
  /** 以账本首行时间为切点的同期对照；无切点时两段都为空。 */
  before: EmbodimentSegment;
  after: EmbodimentSegment;
  samples: EmbodimentSample[];
  /** 该段口径的限定说明，面板要原样展示，避免把词面命中读成因果。 */
  note: string;
}

export interface EmbodimentOpts {
  sinceMs: number;
  untilMs: number;
  signatures: Set<string>;
  /** 账本首行时间：切 before/after 用；null=窗口内还没渲染过卡。 */
  splitAtMs: number | null;
  teamId?: string;
  userId?: string;
  agentId?: string;
  /** 单次扫描的行上限，防止窗口拉太宽把服务打满。 */
  maxRows?: number;
  maxSamples?: number;
}

const NOTE =
  "词面写照：回复里出现卡声明的签名短语（「说一声」「等你拍板」这类）。只说明说话方式被采纳，不证明因果；因果见 A/B 两臂对照。";

function sentencesOf(text: string): number {
  const parts = text
    .split(/[。！？!?\n]+/u)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return parts.length;
}

function segmentOf(rows: { text: string; hits: string[] }[]): EmbodimentSegment {
  const replies = rows.length;
  const withSignature = rows.filter((r) => r.hits.length > 0).length;
  const chars = rows.reduce((sum, r) => sum + r.text.replace(/\s/gu, "").length, 0);
  const sents = rows.reduce((sum, r) => sum + Math.max(1, sentencesOf(r.text)), 0);
  return {
    replies,
    withSignature,
    hitRate: replies === 0 ? 0 : Math.round((withSignature / replies) * 1000) / 1000,
    avgSentenceLen: sents === 0 ? 0 : Math.round((chars / sents) * 10) / 10,
  };
}

/**
 * 扫窗口内的助手回复，算签名命中。任何 DB 异常都向上抛——本探针是证明面，
 * 读不出来就要显式 500（或由调用方降级并写明 skipped），绝不冒充 0 命中。
 */
export function probeEmbodiment(db: EmbodimentDb, opts: EmbodimentOpts): EmbodimentResult {
  const maxRows = opts.maxRows ?? 5000;
  const maxSamples = opts.maxSamples ?? 5;
  const where: string[] = ["role = 'assistant'", "timestamp >= ?", "timestamp <= ?"];
  const params: unknown[] = [opts.sinceMs, opts.untilMs];
  if (opts.teamId !== undefined) {
    where.push("team_id = ?");
    params.push(opts.teamId);
  }
  if (opts.userId !== undefined) {
    where.push("user_id = ?");
    params.push(opts.userId);
  }
  if (opts.agentId !== undefined) {
    where.push("agent_id = ?");
    params.push(opts.agentId);
  }
  const sql =
    `SELECT record_id, session_key, message_text, timestamp FROM l0_conversations WHERE ${where.join(" AND ")} ` +
    `ORDER BY timestamp ASC LIMIT ${maxRows}`;
  const raw = db.prepare(sql).all(...params);
  const sigs = [...opts.signatures];
  const seen: { text: string; hits: string[]; sessionKey: string; recordId: string; ts: string; atMs: number }[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const r = row as { record_id?: unknown; session_key?: unknown; message_text?: unknown; timestamp?: unknown };
    if (typeof r.message_text !== "string" || r.message_text.trim() === "") continue;
    const text = r.message_text;
    const hits = sigs.filter((sig) => text.includes(sig));
    seen.push({
      text,
      hits,
      sessionKey: typeof r.session_key === "string" ? r.session_key : "",
      recordId: typeof r.record_id === "string" ? r.record_id : "",
      ts: new Date(typeof r.timestamp === "number" ? r.timestamp : 0).toISOString(),
      atMs: typeof r.timestamp === "number" ? r.timestamp : 0,
    });
  }
  const bySignature: Record<string, number> = {};
  for (const row of seen) for (const hit of row.hits) bySignature[hit] = (bySignature[hit] ?? 0) + 1;
  const sortedBySignature = Object.fromEntries(
    Object.entries(bySignature).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
  );
  const splitAt = opts.splitAtMs;
  const beforeRows = splitAt === null ? [] : seen.filter((r) => r.atMs < splitAt);
  const afterRows = splitAt === null ? [] : seen.filter((r) => r.atMs >= splitAt);
  const samples = seen
    .filter((r) => r.hits.length > 0)
    .slice(-maxSamples)
    .map((r) => ({
      recordId: r.recordId,
      sessionKey: r.sessionKey,
      ts: r.ts,
      hits: r.hits,
      excerpt: r.text.replace(/\s+/gu, " ").slice(0, 120),
    }));
  const agg = segmentOf(seen);
  return {
    signatures: sigs.length,
    replies: agg.replies,
    withSignature: agg.withSignature,
    hitRate: agg.hitRate,
    avgSentenceLen: agg.avgSentenceLen,
    bySignature: sortedBySignature,
    before: segmentOf(beforeRows),
    after: segmentOf(afterRows),
    samples,
    note: NOTE,
  };
}
