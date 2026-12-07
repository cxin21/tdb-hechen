/**
 * POST /v3/soul/turn —— 每轮注入的唯一入口（ADR-0032 E7）。
 *
 * 为什么从 GET 改成 POST：这一跳不再是「读一段现成文本」，它要拿本轮原话去问模型
 * 「这条消息进来之前你什么心情、读完呢」。原话进 body，不进 query（会进访问日志、也会
 * 被 URL 长度截断）；turnId 进 body，才可能做幂等（同一轮重放不产生第二条读数）。
 *
 * 一次响应交四样东西（E3/E5）：
 *   1. sections.behavior  —— 她最近是怎么做的（带时刻的行为事实，ADR-0033）
 *   2. sections.emotion   —— 本轮情绪读数（≤ emotionBudget，逐字渲染，1-3 行）
 *   3. state              —— 处境行（≤ stateBudget），不带情绪复述
 *   4. emotion            —— 读数元信息（traceId/asOf/轴值），给回执与 trace 对账；
 *                            缺席时只给 emotionMiss，绝不复用上一轮文本（E12）。
 *
 * 死线（E11）：读库 550ms 与自评 1500ms 并发跑，整条 ≤ 2500ms；任一超时只丢自己那一段，
 * 不拿旧值补位——缺席要可见（trace 里 after:null + miss 原因）。
 */
import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";
import type { CoreTenant, IMemoryStore } from "../core/store/types.js";
import type { AgentProfile } from "../core/soul/agent-profile.js";
import { assembleSoulTurn } from "../core/soul/card-service.js";
import { assembleTurnState, type TurnStateAssembly } from "../core/soul/turn-state-assembler.js";
import { EMOTION_SECTION_MAX_CHARS, renderEmotionSection, type EmotionReading } from "../core/soul/emotion-appraisal.js";
import { appraiseEmotionTurn, type AppraiseEmotionTurnResult, type EmotionMiss } from "../core/soul/emotion-turn.js";

/** 一次请求最远能花多久：超过就认定这条链出问题，而不是继续等。 */
const TURN_READ_BUDGET_MS = 550;
const TURN_APPRAISE_BUDGET_MS = 1500;
const TURN_MESSAGE_MAX_CHARS = 8000;
const STATE_BUDGET_MIN = 120;
const STATE_BUDGET_MAX = 2000;
const EMOTION_BUDGET_MIN = 120;
const EMOTION_BUDGET_MAX = 600;

export interface SoulTurnRouteDeps {
  getStore: () => IMemoryStore | null;
  getReadAgentProfile?: () => ((agentId: string) => Promise<AgentProfile | null>) | null;
  /**
   * 自评用的模型。网关已有一个惰性构造的 runner（同 llm 配置），由宿主注入；
   * Core 自己不读 env、不自建连接——单测传假 runner 即可，不需要网络。
   */
  getLlmRunner?: () => Promise<TurnRunner | null | undefined> | TurnRunner | null | undefined;
  logger?: { info?: (msg: string) => void; warn?: (msg: string) => void };
}

/** 自评只需要「给 prompt 拿文本」这一个动作。 */
export interface TurnRunner {
  run(params: {
    prompt: string;
    systemPrompt?: string;
    taskId: string;
    timeoutMs?: number;
    maxTokens?: number;
    reasoningEffort?: string;
  }): Promise<string>;
}

function tenantOfBody(body: Record<string, unknown>): CoreTenant {
  const pick = (key: string): string => {
    const v = body[key];
    return typeof v === "string" && v.trim() !== "" ? v.trim() : "default";
  };
  return { teamId: pick("team"), userId: pick("user"), agentId: pick("agent") };
}

function clampBudget(raw: unknown, lo: number, hi: number, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, Math.floor(n)));
}

/** 缺 turnId 时的兜底键：同一 (session, message) 视为同一轮，重放仍幂等。 */
export function deriveTurnId(session: string, message: string): string {
  return createHash("sha1").update(session + "\u0000" + message).digest("hex").slice(0, 16);
}

/** 超时=没有这一段，不是「拿旧的顶上」。 */
async function withBudget<T>(
  task: Promise<T>,
  ms: number,
  label: string,
  logger?: SoulTurnRouteDeps["logger"],
): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      task,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          logger?.warn?.("[soul-turn] " + label + " 超预算 " + ms + "ms，这一段本轮缺席");
          resolve(null);
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 心境读数：soul_mood_state 按自身半衰期衰减到此刻（心境是聚合模型，不是某条读数）。 */
async function moodAt(
  store: IMemoryStore,
  tenant: CoreTenant,
  now: string,
): Promise<{ valence: number; arousal: number } | null> {
  try {
    const row = store.readSoulMoodState ? await Promise.resolve(store.readSoulMoodState(tenant)) : null;
    if (!row) return null;
    const halfLifeRaw = Number(row.half_life_hours);
    const halfLife = Number.isFinite(halfLifeRaw) && halfLifeRaw > 0 ? halfLifeRaw : 36;
    const updatedMs = Date.parse(String(row.updated_at ?? ""));
    const nowMs = Date.parse(now);
    const dtHours =
      Number.isFinite(updatedMs) && Number.isFinite(nowMs) ? Math.max(0, (nowMs - updatedMs) / 3600000) : 0;
    const decay = Math.pow(2, -dtHours / halfLife);
    const v = Number(row.valence);
    const a = Number(row.arousal);
    if (!Number.isFinite(v) || !Number.isFinite(a)) return null;
    return { valence: v * decay, arousal: a * decay };
  } catch {
    return null;
  }
}

/** 表单里仍生效的红线（与 GET 路径同口径）：读不到就当没有。 */
async function activeRedlines(deps: SoulTurnRouteDeps, tenant: CoreTenant): Promise<string[]> {
  try {
    const read = deps.getReadAgentProfile?.();
    if (typeof read !== "function") return [];
    const agentId = String(tenant.agentId ?? "").trim();
    if (agentId === "") return [];
    const profile = await read(agentId);
    const out: string[] = [];
    for (const item of profile?.redlines ?? []) {
      if (item.active === false) continue;
      const text = String(item.text ?? "").trim();
      if (text !== "") out.push(text);
    }
    return out;
  } catch {
    return [];
  }
}

export interface SoulTurnPayload {
  tenant: CoreTenant;
  session: string;
  personKey?: string;
  turnId: string;
  message: string;
  stateBudget: number;
  emotionBudget: number;
}

/** 解析并校验 body。返回 string = 拒绝原因（400），不静默修正。 */
export function parseSoulTurnBody(body: unknown): SoulTurnPayload | string {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return "body must be an object";
  const record = body as Record<string, unknown>;
  const rawMessage = typeof record.message === "string" ? record.message : "";
  const message =
    rawMessage.length > TURN_MESSAGE_MAX_CHARS ? rawMessage.slice(0, TURN_MESSAGE_MAX_CHARS) : rawMessage;
  const session = typeof record.session === "string" ? record.session.trim() : "";
  const given = typeof record.turnId === "string" ? record.turnId.trim() : "";
  // ADR-0032 E7：缺原话不拒整条请求 —— 这一轮没有自评，但性格段与处境段照常给。
  // 回 400 会让「本轮没有用户消息」的回合连性格段一起丢，代价远大于少一条读数。
  const personRaw = typeof record.person === "string" ? record.person.trim() : "";
  return {
    tenant: tenantOfBody(record),
    session,
    ...(personRaw === "" ? {} : { personKey: personRaw }),
    turnId: given === "" ? deriveTurnId(session, message) : given,
    message,
    stateBudget: clampBudget(record.stateBudget, STATE_BUDGET_MIN, STATE_BUDGET_MAX, 400),
    emotionBudget: clampBudget(record.emotionBudget, EMOTION_BUDGET_MIN, EMOTION_BUDGET_MAX, EMOTION_SECTION_MAX_CHARS),
  };
}

/** 读齐全注入面：性格段 + 处境段 + 本轮情绪段。 */
export async function buildSoulTurn(payload: SoulTurnPayload, deps: SoulTurnRouteDeps, now: string) {
  const store = deps.getStore();
  if (!store) return { ok: false as const, status: 503, message: "soul_turn_unavailable" };
  const { tenant } = payload;
  const readAgentProfile = deps.getReadAgentProfile?.() ?? undefined;
  const redlines = await activeRedlines(deps, tenant);

  // 三件事互不依赖：性格、处境、自评。并发跑，各自超时各自缺席（E11）。
  // W5（ADR-0037）：生活段要按本轮话题挑一条，所以原话必须进装配（W1 起就留了这个口子）。
  const characterTask = assembleSoulTurn({
    store,
    tenant,
    now,
    ...(readAgentProfile ? { readAgentProfile } : {}),
    ...(payload.message.trim() === "" ? {} : { focusText: payload.message }),
  });
  const stateTask = assembleTurnState({
    store,
    tenant,
    now,
    ...(payload.personKey ? { personKey: payload.personKey } : {}),
    ...(payload.session !== "" ? { sessionId: payload.session } : {}),
    ...(redlines.length > 0 ? { redlines } : {}),
    dynamicMaxChars: payload.stateBudget,
  });
  // undefined = 宿主没配模型；统一收成 null，下游只判一个值。
  const runner = deps.getLlmRunner ? ((await deps.getLlmRunner()) ?? null) : null;
  const appraiseTask: Promise<AppraiseEmotionTurnResult> =
    payload.message.trim() === ""
      ? Promise.resolve({ ok: false, miss: "no-message" as EmotionMiss, prior: null })
      : runner
        ? appraiseEmotionTurn({
            store,
            tenant,
            runner,
            session: payload.session,
            turnId: payload.turnId,
            message: payload.message,
            now,
            timeoutMs: TURN_APPRAISE_BUDGET_MS,
          })
        : Promise.resolve({ ok: false, miss: "no-runner" as EmotionMiss, prior: null });

  const [character, state, appraised] = await Promise.all([
    withBudget(characterTask, TURN_READ_BUDGET_MS, "character", deps.logger),
    withBudget(stateTask, TURN_READ_BUDGET_MS, "state", deps.logger),
    appraiseTask,
  ]);

  const sections: Record<string, string> = {};
  const behaviorText = character?.sections?.behavior ?? "";
  if (behaviorText !== "") sections.behavior = behaviorText;
  // W5（ADR-0037）：生活段与本轮话题无关时不存在（不是「空字符串」）——插件据此决定注不注。
  const lifeText = character?.sections?.life ?? "";
  if (lifeText !== "") sections.life = lifeText;

  let emotionMeta:
    | {
        traceId: string;
        asOf: string;
        label: string | null;
        valence: number;
        arousal: number;
        before: EmotionReading | null;
      }
    | undefined;
  let emotionMiss: EmotionMiss | undefined;
  if (appraised.ok) {
    const reading: EmotionReading = appraised.appraisal.after;
    const mood = await moodAt(store, tenant, now);
    const section = renderEmotionSection({
      asOf: now,
      now,
      reading,
      before: appraised.appraisal.before,
      mood,
      budget: payload.emotionBudget,
    });
    if (section !== "") sections.emotion = section;
    emotionMeta = {
      traceId: appraised.traceId,
      asOf: now,
      label: reading.label,
      valence: reading.valence,
      arousal: reading.arousal,
      before: appraised.appraisal.before,
    };
  } else {
    emotionMiss = appraised.miss;
    deps.logger?.warn?.("[soul-turn] 本轮没有情绪读数：" + appraised.miss);
  }

  // ADR-0032 E9：每轮写一行到账记录——命中带 traceId，缺席带原因码。
  // 没有它，trace 上「这一轮没读到」与「这一轮根本没发生」不可分辨，命中率也无从算起。
  // 账本写失败不阻断注入：读数已经落库，少一行审计不该让整轮少一段。
  try {
    const record = store.recordSoulEmotionTurn;
    if (typeof record === "function") {
      await Promise.resolve(
        record.call(store, tenant, {
          turnId: payload.turnId,
          at: now,
          sessionId: payload.session,
          status: appraised.ok ? "hit" : "miss",
          miss: appraised.ok ? null : appraised.miss,
          traceId: appraised.ok ? appraised.traceId : null,
        }),
      );
    }
  } catch (err) {
    deps.logger?.warn?.("[soul-turn] 到账记录写失败：" + (err instanceof Error ? err.message : String(err)));
  }

  const stateData: TurnStateAssembly | null = state;
  return {
    ok: true as const,
    data: {
      sections,
      ...(stateData ? { state: stateData } : {}),
      ...(emotionMeta ? { emotion: emotionMeta } : {}),
      ...(emotionMiss ? { emotionMiss } : {}),
      chars: Object.values(sections).join("").length,
    },
  };
}

export async function handleSoulTurnRoute(
  req: unknown,
  parseJsonBody: (req: never) => Promise<unknown>,
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void,
  res: ServerResponse,
  deps: SoulTurnRouteDeps,
): Promise<boolean> {
  let body: unknown;
  try {
    body = await parseJsonBody(req as never);
  } catch {
    sendJson(res, 400, { code: 400, message: "invalid_json_body" });
    return true;
  }
  const payload = parseSoulTurnBody(body);
  if (typeof payload === "string") {
    sendJson(res, 400, { code: 400, message: payload });
    return true;
  }
  const now = new Date().toISOString();
  try {
    const out = await buildSoulTurn(payload, deps, now);
    if (!out.ok) {
      sendJson(res, out.status, { code: out.status, message: out.message });
      return true;
    }
    sendJson(res, 200, { code: 0, data: out.data });
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    deps.logger?.warn?.("[soul-turn] failed: " + message);
    sendJson(res, 503, { code: 503, message: "soul_turn_failed" });
    return true;
  }
}
