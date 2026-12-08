/**
 * 通道 B（每轮尾巴）的渲染：心境一行 + 未完的事（≤3 条）+ 校准句（有数据才写）。
 *
 * 为什么要单独一层：turn 的预算只有 400 字，而校准句是可选的；
 * 一旦加上就超预算，整句丢掉，不能留半句。这个取舍必须能被单测钉住，
 * 所以从 card-service 里抽出来做成纯函数。
 */
import type { SoulCalibrationRow } from "../store/soul-event-types.js";
import { calibrationLinesFromRows } from "./card-v13.js";
import { OPEN_LOOPS_MAX, PERSONA_TURN_MAX_CHARS } from "./traits.js";

export interface SoulTurnStateInput {
  /** 已渲染好的心境行（可为空）。 */
  moodLine: string;
  /** 未完的事，按优先级排；这里只负责单行化与截到 3 条。 */
  openLoops: ReadonlyArray<string>;
  /** 校准原始行；没有就不写「把握」，也不写死 high/medium。 */
  calibration?: ReadonlyArray<SoulCalibrationRow>;
  /**
   * 跨轮方向（判据 2 前半句「与前几轮相关」）：由 mood-trend.ts 从 soul_mood_events 算出。
   * 没有就不写——空串/空行会让「几轮都这样」看起来像「这一轮没变化」。
   */
  trendLine?: string;
  /**
   * 在往哪儿使劲：由 intent-maintenance.ts 的门禁算出（desire 层，ADR-0041）。
   * 已经是渲染好的单行；空串 = 没有通过门禁的方向，整行不写。
   */
  intentLine?: string;
  /**
   * 改口：由 stance-shift.ts 选出的一条（同一 object 前后两条逐字原话 + 两个时刻）。
   * 已是渲染好的单行；空串 = 没有可念的改口，整行不写。
   */
  stanceLine?: string;
  /** 重复（ADR-0049）：同一件事第 N 回了，只给次数与日期。 */
  recurrenceLine?: string;
  /**
   * 被说服（ADR-0051）：同一 object 上他先反对、她后来接受，两段原话 + 两个时刻。
   * 优先级最低：它比「改口」「重复」都更接近回顾，预算不够时先丢它。
   */
  persuasionLine?: string;
  maxChars?: number;
}

export interface SoulTurnStateResult {
  text: string;
  openLoops: string[];
}

function oneLine(text: string): string {
  return String(text ?? "").replace(/\s+/gu, " ").trim();
}

/** turn 尾巴：先保心境与未完的事，校准句整句放不下就整句丢。 */
export function renderSoulTurnState(input: SoulTurnStateInput): SoulTurnStateResult {
  const maxChars = input.maxChars ?? PERSONA_TURN_MAX_CHARS;
  const openLoops = input.openLoops.map(oneLine).filter((text) => text !== "").slice(0, OPEN_LOOPS_MAX);
  const pending = openLoops.length > 0 ? `未完的事：${openLoops.join("；")}` : "";
  const mood = input.moodLine.trim();
  const trend = oneLine(input.trendLine ?? "");
  const intent = oneLine(input.intentLine ?? "");
  // 顺序：此刻心境 → 这几轮的方向 → 未完的事 → 校准。方向紧跟心境：
  // 它不是另一件事，是同一件事的时间维度（「偏沉」是几点，「连压三次」是几天）。
  const lines: string[] = [];
  if (mood !== "") lines.push(mood);
  // 方向紧跟心境（同一件事的时间维度），但同样是整行丢：放不下就不写，不截半句。
  if (intent !== "") {
    const withIntent = [mood, intent, pending].filter((line) => line !== "").join("\n");
    if (withIntent.length <= maxChars) lines.push(intent);
  }
  if (pending !== "") lines.push(pending);
  // 改口紧跟在未完的事之后：它是同一批事实里的「他/我换过说法」，不是新一轮的方向。
  // 同样整行丢：两句原话截一半比不念更误导。
  const stance = oneLine(input.stanceLine ?? "");
  if (stance !== "" && [...lines, stance].join("\n").length <= maxChars) lines.push(stance);
  // 重复行放在改口之后：先看「说法变了没有」，再看「事情第几回了」——顺序反了会先下结论。
  const recurrence = oneLine(input.recurrenceLine ?? "");
  if (recurrence !== "" && [...lines, recurrence].join("\n").length <= maxChars) lines.push(recurrence);
  // 被说服放在最后：它回答的是「上一次怎么讲通的」，比「说法变了没有」「第几回了」更远一层。
  // 整行丢，与其它事实行同一条规矩——两句原话截一半比不念更误导。
  const persuasion = oneLine(input.persuasionLine ?? "");
  if (persuasion !== "" && [...lines, persuasion].join("\n").length <= maxChars) lines.push(persuasion);
  if (trend !== "") {
    const withTrend = [mood, trend, intent, pending].filter((line) => line !== "").join("\n");
    // 预算优先保心境与未完的事：方向句放不下就整句丢（不截半句）。
    if (withTrend.length <= maxChars) lines.splice(mood === "" ? 0 : 1, 0, trend);
  }

  const calibration = calibrationLinesFromRows(input.calibration ?? [], { maxDomains: 1 })
    .map((line) => oneLine(line.text))
    .filter((line) => line !== "")
    .map((line) => `记得：${line}`);
  for (const line of calibration) {
    const candidate = [...lines, line].join("\n");
    if (candidate.length > maxChars) break; // 留半句比不写更误导，整条丢。
    lines.push(line);
  }

  const text = lines.join("\n");
  return {
    text: text.length <= maxChars ? text : text.slice(0, Math.max(0, maxChars - 1)).trimEnd() + "…",
    openLoops,
  };
}

export { assembleTurnState } from "./turn-state-assembler.js";

