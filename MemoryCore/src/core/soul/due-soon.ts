/**
 * 提前提醒（due-soon）：还没到期、但快到了的事，先说一句。
 *
 * 为什么单独成模块（ADR-0048）：
 * - ADR-0043 只处理 `due_at <= now`。人不会等到交期过了才想起来——提前一天就会惦记。
 *   这两件事的判据完全不同（一个是「该发生了」，一个是「快到点了」），混在一个函数里
 *   会让「提前」和「迟到」共用一个时间比较，改一侧就动另一侧。
 * - 与 open-loop / due 行同一口径：只给数据与时点，不写判词（没有「你要」「赶紧」「已逾期」）。
 * - 与 open-loop 一样纯函数：不写库、不改状态，读面拿到什么都由调用方决定。
 *
 * 窗口取 24 小时：再长就变成「这周还有事」的清单，而不是提醒；再短就成了闹钟。
 */

/** 提前多久开始念（小时）。 */
export const DUE_SOON_WINDOW_HOURS = 24;
/** 一次最多念几行：提醒不是清单。 */
export const DUE_SOON_MAX_LINES = 2;
/** 单行宽度上限，超出截标题。 */
export const DUE_SOON_LINE_MAX_CHARS = 90;
/** 标题最多留多少字（超了截断，避免把整句目标塞进行里）。 */
export const DUE_SOON_TITLE_MAX_CHARS = 40;

/** 结构化的最小输入：只认这三列，便于单测直接造行。 */
export interface DueSoonGoalRow {
  goal_id?: unknown;
  title?: unknown;
  due_at?: unknown;
  status?: unknown;
}

export interface DueSoonRow {
  goalId: string;
  title: string;
  dueAt: string;
  /** 距到期还有多少毫秒（> 0）。 */
  leadMs: number;
}

export interface SelectDueSoonOptions {
  now: string;
  windowHours?: number;
  limit?: number;
}

/** 本地时区的「MM-DD HH:mm」（与行为事实段同一口径：注入面只允许一个时区）。 */
function localStamp(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms + 8 * 3600_000);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/**
 * 挑出「还没到、但在窗口内」的目标。
 *
 * 硬条件四条，一条不满足就不念：
 * 1. due_at 可解析（不可解析的行连时间都没有，念出来是猜）；
 * 2. due_at 严格大于 now（到期的走 ADR-0043 那条路，不在这里重复念）；
 * 3. 距到期 <= windowHours（窗口外的不叫提醒）；
 * 4. status 不是 done / abandoned（已收口的事提前念就是噪音；blocked 仍念——它还没做完）。
 *
 * 排序：先到期的在前；同刻按 goal_id，保证同输入同输出（幂等，便于判据比对）。
 */
export function selectDueSoon(rows: readonly DueSoonGoalRow[], opts: SelectDueSoonOptions): DueSoonRow[] {
  const nowMs = Date.parse(String(opts.now ?? ""));
  if (!Number.isFinite(nowMs)) return [];
  const windowMs = Math.max(1, Number(opts.windowHours ?? DUE_SOON_WINDOW_HOURS)) * 3600_000;
  const limit = Math.max(0, Math.floor(Number(opts.limit ?? DUE_SOON_MAX_LINES)));
  const out: DueSoonRow[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const status = String(row?.status ?? "active").trim();
    if (status === "done" || status === "abandoned") continue;
    const dueAt = String(row?.due_at ?? "").trim();
    const dueMs = Date.parse(dueAt);
    if (dueAt === "" || !Number.isFinite(dueMs)) continue;
    const leadMs = dueMs - nowMs;
    if (leadMs <= 0 || leadMs > windowMs) continue;
    const title = String(row?.title ?? "").trim();
    if (title === "") continue;
    const goalId = String(row?.goal_id ?? title).trim();
    if (seen.has(goalId)) continue;
    seen.add(goalId);
    out.push({ goalId, title, dueAt, leadMs });
  }
  out.sort((a, b) => a.leadMs - b.leadMs || (a.goalId < b.goalId ? -1 : a.goalId > b.goalId ? 1 : 0));
  return out.slice(0, limit);
}

/** 「还有 6 小时」/「还有不到 1 小时」：向上取整，宁可早说一句也不迟说。 */
export function dueSoonLeadText(leadMs: number): string {
  const hours = Math.ceil(Math.max(0, leadMs) / 3600_000);
  return hours <= 1 ? "还有不到 1 小时" : `还有 ${hours} 小时`;
}

/** 一行一件事：「- 还有 6 小时：<title>（12-08 22:30 到期）」。 */
export function renderDueSoonLine(row: DueSoonRow): string {
  const stamp = localStamp(row.dueAt);
  const suffix = stamp === "" ? "" : `（${stamp} 到期）`;
  const head = `- ${dueSoonLeadText(row.leadMs)}：`;
  const room = Math.max(8, DUE_SOON_LINE_MAX_CHARS - head.length - suffix.length);
  let title = row.title;
  if (title.length > Math.min(room, DUE_SOON_TITLE_MAX_CHARS)) {
    title = title.slice(0, Math.min(room, DUE_SOON_TITLE_MAX_CHARS) - 1) + "…";
  }
  return `${head}${title}${suffix}`;
}

/** 读面 → 注入行（纯函数：rows 为空、now 不可解析都返回空数组）。 */
export function dueSoonLines(rows: readonly DueSoonGoalRow[], opts: SelectDueSoonOptions): string[] {
  return selectDueSoon(rows, opts).map(renderDueSoonLine);
}
