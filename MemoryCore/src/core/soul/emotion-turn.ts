/**
 * 每轮情绪自评（ADR-0031 D1/D2 + ADR-0032 E7/E8）：一次 LLM 调用，读两份数。
 *
 * 为什么是「一次调用给两个读数」：before 是「这条消息进来之前她什么心情」，after 是
 * 「读完这条消息之后什么心情」。分两次调用会拿到两个互不相干的模型状态，before 就不是
 * 「同一时刻的她」，Δ 也就没有意义。带上 prior（上一条 after，原样、不衰减）是为了让
 * 模型自己判断「3 天前那点闷现在还剩多少」——这个判断归模型，不归半衰期常量。
 *
 * 失败语义（E12「没有中间态」）：闸门不过 / 超时 / 空响应都返回 ok:false，一行不写。
 * 绝不拿 prior 衰减值或上一轮文本凑一行——假读数比缺席更坏。
 */
import type { LLMRunner } from "../types.js";
import type { CoreTenant } from "../store/types.js";
import type { SoulEmotionRecord } from "./types.js";
import { parseEmotionAppraisal, type EmotionAppraisal, type EmotionReading } from "./emotion-appraisal.js";
import { buildEmotionAppraisalPrompt, EMOTION_APPRAISAL_SYSTEM_PROMPT } from "./emotion-appraisal-prompt.js";

/**
 * 写进 soul_emotions.template_version 的判据版本。
 * 换 prompt 或换闸门口径就换版本号：旧行不被静默改写，审计能看出当时按哪版判的。
 */
export const EMOTION_TEMPLATE_VERSION = "llm-self-appraisal-v1";

/** 写路径只需要这两个口；不绑死 SqliteStore，单测用内存假店即可。 */
export interface EmotionStorePort {
  listSoulEmotions?: (
    tenant?: CoreTenant,
    opts?: { limit?: number; object?: string; since?: string; phase?: "before" | "after" },
  ) => SoulEmotionRecord[] | Promise<SoulEmotionRecord[]>;
  /** 存储端口是 MaybePromise（SqliteStore 同步、别的实现可能异步），这里两种都收。 */
  commitSoulEmotions?: (
    tenant: CoreTenant | undefined,
    rows: SoulEmotionRecord[],
  ) => { inserted: number } | Promise<{ inserted: number }>;
}

/** 缺席原因。只进日志与 trace，不进注入面。 */
export type EmotionMiss =
  | "no-message"
  | "no-store"
  /** 网关没有可用的模型（未配置 llm / 构造失败）：这一轮没有读数，不是「中性」。 */
  | "no-runner"
  | "llm-timeout"
  | "llm-error"
  | "empty-response"
  | "gate:G1"
  | "gate:G2"
  | "gate:G3"
  | "gate:G4"
  | "gate:G5"
  | "gate:G6";

export interface EmotionPrior {
  reading: EmotionReading;
  /** 这条 prior 的发生时刻（ISO）；注入面用它算「多久以前」。 */
  at: string;
}

export type AppraiseEmotionTurnResult =
  | {
      ok: true;
      appraisal: EmotionAppraisal;
      prior: EmotionPrior | null;
      /** 本次新写入的行数（幂等重放时为 0）。 */
      inserted: number;
      /** 幂等键：同一轮重复调用只会有一组行。 */
      traceId: string;
    }
  | { ok: false; miss: EmotionMiss; reason?: string; prior: EmotionPrior | null };

export interface AppraiseEmotionTurnInput {
  store: EmotionStorePort;
  tenant?: CoreTenant;
  runner: Pick<LLMRunner, "run">;
  session: string;
  turnId: string;
  message: string;
  /** 本轮时刻（ISO）。读数与 appraised_at 都写它——写「这一轮属于哪一刻」，不写「现在」。 */
  now: string;
  /** 自评死线。默认 1500ms：整轮 turn 2500ms 里留给读库与渲染。 */
  timeoutMs?: number;
  maxTokens?: number;
}

/** 把库里的行读成一条读数。label 空串 = 当时判「没有明显情绪」，读面按 null 处理。 */
export function readingOfRecord(rec: SoulEmotionRecord): EmotionReading {
  const label = typeof rec.label === "string" && rec.label.trim() !== "" ? rec.label.trim() : null;
  return { label, valence: rec.valence, arousal: rec.arousal };
}

/** 最近一条 after 读数（原样，不衰减）。没有就是 null——不拿旧行凑。 */
export async function latestAfterReading(
  store: EmotionStorePort,
  tenant?: CoreTenant,
): Promise<{ rec: SoulEmotionRecord; prior: EmotionPrior } | null> {
  const rows = (await store.listSoulEmotions?.(tenant, { phase: "after", limit: 1 })) ?? [];
  const rec = rows[0];
  if (!rec || typeof rec.at !== "string" || rec.at === "") return null;
  return { rec, prior: { reading: readingOfRecord(rec), at: rec.at } };
}

/**
 * 「多久以前」的人话：给模型读的相对时间。
 * 只做除法与取整，不改写语义——模型自己判断这点时间该剩多少。
 */
export function ageText(at: string, now: string): string {
  const from = Date.parse(at);
  const to = Date.parse(now);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return "此前";
  const minutes = Math.max(0, Math.round((to - from) / 60000));
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return minutes + " 分钟前";
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours + " 小时前";
  const days = Math.round(hours / 24);
  if (days < 30) return days + " 天前";
  return Math.round(days / 30) + " 个月前";
}

/** 缺 turnId 会写出无主的行，直接拒；调用方负责造键（sha1(session\0message)[0:16]）。 */
function requireTurnId(turnId: string): string {
  const t = (turnId ?? "").trim();
  if (t === "") throw new Error("appraiseEmotionTurn: turnId 必填（幂等键，缺了会写出重复行）");
  return t;
}

/**
 * 跑一轮自评并落两行（before/after）。
 *
 * 落库键：episode_id = turnId + "#before" / "#after"。主键含 episode_id，
 * 同一轮重放是 INSERT OR IGNORE 幂等的——不会因为重试多出第二条读数。
 */
export async function appraiseEmotionTurn(input: AppraiseEmotionTurnInput): Promise<AppraiseEmotionTurnResult> {
  const message = typeof input.message === "string" ? input.message : "";
  const priorHit = await latestAfterReading(input.store, input.tenant);
  const prior = priorHit === null ? null : priorHit.prior;
  if (message.trim() === "") return { ok: false, miss: "no-message", prior };
  if (!input.store.commitSoulEmotions) return { ok: false, miss: "no-store", prior };
  const turnId = requireTurnId(input.turnId);

  const prompt = buildEmotionAppraisalPrompt({
    message,
    prior: prior === null ? null : { reading: prior.reading, ageText: ageText(prior.at, input.now) },
  });

  let raw = "";
  try {
    raw = await input.runner.run({
      prompt,
      systemPrompt: EMOTION_APPRAISAL_SYSTEM_PROMPT,
      taskId: "memory.soul-emotion-appraisal",
      timeoutMs: input.timeoutMs ?? 1500,
      maxTokens: input.maxTokens ?? 512,
      // 这一跳在注入路径上，思考只会把 1.5s 死线吃掉；判读数不需要推理链。
      reasoningEffort: "none",
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      miss: /timeout|timed out|abort/i.test(msg) ? "llm-timeout" : "llm-error",
      reason: msg.slice(0, 200),
      prior,
    };
  }
  if (typeof raw !== "string" || raw.trim() === "") return { ok: false, miss: "empty-response", prior };

  const parsed = parseEmotionAppraisal(raw, { message, prior: prior === null ? null : prior.reading });
  if (!parsed.ok) {
    return { ok: false, miss: parsed.gate === "G1" ? "gate:G1" : ("gate:" + parsed.gate) as EmotionMiss, reason: parsed.reason, prior };
  }

  const value = parsed.value;
  const base = {
    at: input.now,
    object: value.trigger.referent,
    templateVersion: EMOTION_TEMPLATE_VERSION,
    appraisedAt: input.now,
    turnId,
    evidenceQuote: value.trigger.quote,
  };
  const rows: SoulEmotionRecord[] = [];
  if (value.before !== null) {
    rows.push({
      ...base,
      episodeId: turnId + "#before",
      label: value.before.label === null ? "" : value.before.label,
      valence: value.before.valence,
      arousal: value.before.arousal,
      // intensity 不再是判断结果，只是 |v| 的镜像：心境聚合要一条强度，别再引入第二个自由度。
      intensity: Math.abs(value.before.valence),
      phase: "before",
    });
  }
  rows.push({
    ...base,
    episodeId: turnId + "#after",
    label: value.after.label === null ? "" : value.after.label,
    valence: value.after.valence,
    arousal: value.after.arousal,
    intensity: Math.abs(value.after.valence),
    phase: "after",
  });

  const { inserted } = await input.store.commitSoulEmotions(input.tenant, rows);
  return { ok: true, appraisal: value, prior, inserted, traceId: turnId };
}
