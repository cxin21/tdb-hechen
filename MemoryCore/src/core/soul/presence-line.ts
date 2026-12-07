/**
 * 在场感：她上次跟他说上话是什么时候、他说的是哪句（ADR-0042）。
 *
 * 病灶（docs/design/presence-time.md K1/K2）：
 *  - 注入面里唯一那条「距上一条 N 天」来自插件进程内的 Map（dsh-plugin/src/scene.ts），
 *    重启或新会话就消失——久别这一档因此结构性漏掉。
 *  - Core 侧算过 silenceHours（turn-state-assembler.ts:437），但唯一消费是个布尔闸，
 *    产物只有半句不含量值的「有一阵没听见他」。
 *
 * 这里只做一件事：从事件层取出他最后一句逐字原话与那个时刻，渲染成一行事实。
 * 不给「你该关心他」这类指令，也不给「好久没见我」这类心理话术（ADR-0032）。
 */

/** 短于一天的间隔由「场合行」交代（插件 scene 行），Core 不重复说同一件事。 */
export const PRESENCE_MIN_SILENCE_HOURS = 24;
/** 整行上限：处境行总预算 120 字，这一行不能吃掉一半。 */
export const PRESENCE_LINE_MAX_CHARS = 80;
/** 引文上限：超了就只报时刻，不引半句——截一半的句子既不是原话，也不好读。 */
export const PRESENCE_QUOTE_MAX_CHARS = 30;
/** 档案时区固定东八区（与 PROFILE_TIME_ZONE=Asia/Shanghai 一致），不跟随服务器本地时区。 */
const PRESENCE_UTC_OFFSET_MINUTES = 8 * 60;

export interface PresenceUtterance {
  /** 这句原话发生的时刻（毫秒）。 */
  atMs: number;
  /** 逐字原话（未规范化，渲染时再折叠空白）。 */
  text: string;
}

interface EpisodeQuoteLike {
  text?: string;
  role?: string;
  /** 回查用的 L0 record_id；本模块不用，但真实行带着它，读面类型不能比数据窄。 */
  recordId?: string;
  at?: string;
}

export interface EpisodeLike {
  at?: string;
  quote?: EpisodeQuoteLike | null;
}

function toMs(value: unknown): number {
  const raw = String(value ?? "");
  if (raw === "") return Number.NaN;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : Number.NaN;
}

/** 空白折叠 + 去行尾标点：注入面里的引文不该拖着句号。 */
function tidyQuote(text: unknown): string {
  return String(text ?? "")
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/[。！？!?，,；;：:\s]+$/u, "");
}

/**
 * 取「他最后说的一句」：只认 role=user 的逐字引文，且时刻不晚于 now。
 *
 * 为什么只认 user：她自己的话不是「他来过」的证据；助手独白的行在事件层里也存在，
 * 拿它当在场感等于自问自答。
 */
export function pickLastUserUtterance(
  episodes: ReadonlyArray<EpisodeLike> | null | undefined,
  nowIso: string,
): PresenceUtterance | undefined {
  const nowMs = toMs(nowIso);
  let best: PresenceUtterance | undefined;
  for (const episode of episodes ?? []) {
    if (!episode) continue;
    const quote = episode.quote;
    if (!quote || String(quote.role ?? "") !== "user") continue;
    const text = tidyQuote(quote.text);
    if (text === "") continue;
    // quote.at 优先（那句话自己的时刻），回落 episode.at（事件时刻）。
    const atMs = Number.isFinite(toMs(quote.at)) ? toMs(quote.at) : toMs(episode.at);
    if (!Number.isFinite(atMs)) continue;
    if (Number.isFinite(nowMs) && atMs > nowMs) continue;
    if (best === undefined || atMs > best.atMs) best = { atMs, text };
  }
  return best;
}

/** 「12-04 21:14」：东八区的月-日 时:分（两位补零，便于逐字比对）。 */
export function presenceStamp(atMs: number): string {
  if (!Number.isFinite(atMs)) return "";
  const d = new Date(atMs + PRESENCE_UTC_OFFSET_MINUTES * 60_000);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()) + " " + pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes());
}

/**
 * 渲染一行在场事实：
 *   间隔 >= 24h：`上次说话：12-04 21:14「先把结论给我」`
 *   引文过长：只剩时刻（`上次说话：12-04 21:14`），不引半句；
 *   没到 24h 或没有可核对的原话：空串，调用方整行不写。
 */
export function renderPresenceLine(input: {
  utterance?: PresenceUtterance;
  nowIso: string;
  minSilenceHours?: number;
  maxChars?: number;
}): string {
  const utterance = input.utterance;
  if (!utterance) return "";
  const nowMs = toMs(input.nowIso);
  if (!Number.isFinite(nowMs) || !Number.isFinite(utterance.atMs)) return "";
  const minHours = Number.isFinite(input.minSilenceHours)
    ? Number(input.minSilenceHours)
    : PRESENCE_MIN_SILENCE_HOURS;
  const silentHours = (nowMs - utterance.atMs) / 3_600_000;
  if (!(silentHours >= minHours)) return "";
  const stamp = presenceStamp(utterance.atMs);
  if (stamp === "") return "";
  const quote = tidyQuote(utterance.text);
  const head = "上次说话：" + stamp;
  const line = quote !== "" && quote.length <= PRESENCE_QUOTE_MAX_CHARS ? head + "「" + quote + "」" : head;
  const maxChars = Number.isFinite(input.maxChars) ? Number(input.maxChars) : PRESENCE_LINE_MAX_CHARS;
  // 整行丢：与 fitSoulPrompt / 尾巴预算同一条规矩，绝不切半句。
  return line.length > maxChars ? "" : line;
}