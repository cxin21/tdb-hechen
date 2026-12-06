/**
 * 判据 2 前半句（「turn 每轮不同且与前几轮相关」）的跨轮项：从 soul_mood_events 账本
 * 读最近几轮的情绪方向，说成一句人话。
 *
 * 为什么放进账本而不是 soul_state：soul_state 每租户只留一行（PRIMARY KEY team/user/agent），
 * 没有逐 tick 历史，读不出「前几轮」。soul_mood_events 是 append-only 的 appraisal/regulation/decay
 * 三账，只有它带时序。生产实测（2026-11-22）连续 4 次 GET /v3/soul/turn 文本逐字相同
 * （sha256 前 16 位恒 b3efe8751f65eb35），因为 renderMoodLine 只做「此刻多沉」的确定性映射，
 * 一个跨轮项都没有——这一层补的就是那个缺口。
 *
 * 纪律：只读账本、纯函数、不写库；样本不够就返回 null（不写「最近有点波动」这种没信息量的句子）。
 */

/** 只用到这三列，不依赖 store 的完整行类型（便于单测直接造）。 */
export interface MoodTrendEvent {
  at: string;
  kind: string;
  deltaValence: number;
  label?: string | null;
}

export interface MoodTrend {
  /** 可直接进尾巴的一句；样本不足或没有方向时是 null（调用侧不写空壳）。 */
  line: string | null;
  /** 尾部同号连续段长度（只看 appraisal）。 */
  trailingRun: number;
  direction: "up" | "down" | "flat";
  /** 最近几轮 appraisal 的 deltaValence 净和。 */
  net: number;
  /** 参与判读的 appraisal 条数。 */
  samples: number;
}

/**
 * 卡面版（DD4 情绪沿革）：同一条方向，但**一个数字都不写**。
 *
 * 为什么另出一个函数：账本版（上面的 line）为了可复算带着次数与净和（「连着 3 次」「净 -0.35」），
 * 那是给尾巴/日志看的；稳定卡上有判据 12——卡面不许出现 0–1 数值与统计。同一份数据、
 * 两种读者、两种写法，不要把「给机器核对的量」印在人设卡上。
 */
export function moodTrendCardLine(trend: MoodTrend): string | null {
  if (trend.samples === 0) return null;
  if (trend.direction === "down" && trend.trailingRun >= MOOD_TREND_MIN_RUN) {
    return "连着几轮往下压，这一轮还没缓过来。";
  }
  if (trend.direction === "up" && trend.trailingRun >= MOOD_TREND_MIN_RUN) {
    return "连着几轮在往回缓，气慢慢顺了。";
  }
  if (trend.samples >= MOOD_TREND_MIN_SAMPLES && Math.abs(trend.net) >= MOOD_TREND_FLAT_EPS) {
    return trend.net < 0 ? "这几轮净往下，还没回头。" : "这几轮净往回缓，缓过来了一些。";
  }
  return null;
}

const MOOD_TREND_DEFAULT_MAX_EVENTS = 8;
const MOOD_TREND_MIN_RUN = 2;
const MOOD_TREND_FLAT_EPS = 0.05;
const MOOD_TREND_MIN_SAMPLES = 3;

function signOf(delta: number): -1 | 0 | 1 {
  if (!Number.isFinite(delta)) return 0;
  if (delta <= -MOOD_TREND_FLAT_EPS) return -1;
  if (delta >= MOOD_TREND_FLAT_EPS) return 1;
  return 0;
}

function oneLine(text: string): string {
  return String(text ?? "").replace(/\s+/gu, " ").trim();
}

/**
 * 从账本行算跨轮方向。三条判据按优先级：
 *   ① 尾部同号连续 ≥2 次 → 说「连着 N 次」；
 *   ② 净和越过 ±0.05 且样本 ≥3 → 说「这几轮净…」；
 *   ③ 其余 → null。
 * 只用 appraisal（因）：decay 是时间自己把偏离拉回基线，regulation 是回收超出部分，
 * 把它们算进「方向」会把「我自己缓过来了」说成「又出事了」。
 */
export function moodTrendFromEvents(
  events: ReadonlyArray<MoodTrendEvent>,
  opts?: { maxEvents?: number; minRun?: number; flatEps?: number; minSamples?: number },
): MoodTrend {
  const maxEvents = Math.max(1, Math.floor(opts?.maxEvents ?? MOOD_TREND_DEFAULT_MAX_EVENTS));
  const minRun = Math.max(2, Math.floor(opts?.minRun ?? MOOD_TREND_MIN_RUN));
  const minSamples = Math.max(1, Math.floor(opts?.minSamples ?? MOOD_TREND_MIN_SAMPLES));
  // 账本读出来是 at DESC, id DESC；这里要按时间正序看「最近几轮」的走向。
  const ordered = (events ?? [])
    .filter((e) => e && e.kind === "appraisal" && Number.isFinite(Number(e.deltaValence)))
    .slice()
    .sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0))
    .slice(-maxEvents);
  const samples = ordered.length;
  const net = ordered.reduce((sum, e) => sum + Number(e.deltaValence), 0);
  if (samples === 0) {
    return { line: null, trailingRun: 0, direction: "flat", net: 0, samples: 0 };
  }
  const lastSign = signOf(Number(ordered[ordered.length - 1]!.deltaValence));
  let trailingRun = lastSign === 0 ? 0 : 1;
  if (lastSign !== 0) {
    for (let i = ordered.length - 2; i >= 0; i -= 1) {
      if (signOf(Number(ordered[i]!.deltaValence)) !== lastSign) break;
      trailingRun += 1;
    }
  }
  const direction: MoodTrend["direction"] =
    lastSign === 0 ? "flat" : lastSign > 0 ? "up" : "down";
  if (direction !== "flat" && trailingRun >= minRun) {
    const line =
      direction === "down"
        ? `连着 ${trailingRun} 次往下压，这一轮还没缓过来。`
        : `连着 ${trailingRun} 次往回缓，正在缓过来。`;
    return { line: oneLine(line), trailingRun, direction, net, samples };
  }
  if (samples >= minSamples && Math.abs(net) >= MOOD_TREND_FLAT_EPS) {
    const line =
      net < 0
        ? `这几轮净往下（${net.toFixed(2)}），还没回头。`
        : `这几轮净往回缓（+${net.toFixed(2)}）。`;
    return { line: oneLine(line), trailingRun, direction, net, samples };
  }
  return { line: null, trailingRun, direction, net, samples };
}
